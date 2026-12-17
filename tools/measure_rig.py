"""Measure per-bone limb radii (and segment lengths) straight from a .glb mesh+skeleton.

Used to quantify the retarget problem: the source UAL1 skeleton is slim, the modular
Quaternius bodies are much thicker, so a hand contact point expressed in *source* thigh
space ends up buried inside the *target* thigh.

Usage:  python tools/measure_rig.py <file.glb> [bone ...] [--json out.json]
"""
import json, struct, sys
import numpy as np

CT = {5120: ("b", 1), 5121: ("B", 1), 5122: ("h", 2), 5123: ("H", 2), 5125: ("I", 4), 5126: ("f", 4)}
NC = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}


def load_glb(path):
    d = open(path, "rb").read()
    assert d[:4] == b"glTF", path
    off, j, b = 12, None, None
    while off < len(d):
        clen, ctype = struct.unpack_from("<II", d, off)
        off += 8
        chunk = d[off:off + clen]
        off += clen
        if ctype == 0x4E4F534A:
            j = json.loads(chunk)
        elif ctype == 0x004E4942:
            b = chunk
    return j, b


def read_acc(j, b, idx):
    a = j["accessors"][idx]
    bv = j["bufferViews"][a["bufferView"]]
    n = NC[a["type"]]
    fmt, size = CT[a["componentType"]]
    base = bv.get("byteOffset", 0) + a.get("byteOffset", 0)
    stride = bv.get("byteStride", size * n)
    out = []
    for i in range(a["count"]):
        out.append(struct.unpack_from("<" + fmt * n, b, base + i * stride))
    arr = np.array(out)
    if a.get("normalized") and a["componentType"] == 5121:
        arr = arr / 255.0
    elif a.get("normalized") and a["componentType"] == 5123:
        arr = arr / 65535.0
    return arr.astype(np.float64)


def q_to_mat(q):
    x, y, z, w = q
    return np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
                     [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
                     [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])


def node_local(n):
    if "matrix" in n:
        m = np.array(n["matrix"], float).reshape(4, 4, order="F")
        return m
    t = np.array(n.get("translation", [0, 0, 0]), float)
    r = np.array(n.get("rotation", [0, 0, 0, 1]), float)
    s = np.array(n.get("scale", [1, 1, 1]), float)
    m = np.eye(4)
    m[:3, :3] = q_to_mat(r) * s[None, :]
    m[:3, 3] = t
    return m


def world_matrices(j):
    nodes = j["nodes"]
    parent = {}
    for i, n in enumerate(nodes):
        for c in n.get("children", []):
            parent[c] = i
    W = {}

    def calc(i):
        if i in W:
            return W[i]
        m = node_local(nodes[i])
        if i in parent:
            m = calc(parent[i]) @ m
        W[i] = m
        return m

    for i in range(len(nodes)):
        calc(i)
    return W


def main():
    path = sys.argv[1]
    want = [a for a in sys.argv[2:] if not a.startswith("--")]
    j, b = load_glb(path)
    W = world_matrices(j)
    names = {i: n.get("name", "") for i, n in enumerate(j["nodes"])}
    by_name = {v: k for k, v in names.items()}
    # child bone per node (for the axis)
    kids = {}
    for i, n in enumerate(j["nodes"]):
        for c in n.get("children", []):
            kids[i] = c
    # gather skinned vertices per dominant joint
    pts = {}
    for ni, n in enumerate(j["nodes"]):
        if "mesh" not in n:
            continue
        mesh = j["meshes"][n["mesh"]]
        M = W[ni]
        for prim in mesh["primitives"]:
            at = prim["attributes"]
            if "JOINTS_0" not in at:
                continue
            P = read_acc(j, b, at["POSITION"])
            J = read_acc(j, b, at["JOINTS_0"]).astype(int)
            Wt = read_acc(j, b, at["WEIGHTS_0"])
            if "skin" in n:
                # bake bind pose: skin uses inverse bind matrices; in rest pose node worlds are the bind pose,
                # so POSITION in mesh space transformed by the mesh node world is already correct.
                pass
            ph = np.hstack([P, np.ones((len(P), 1))])
            world = (M @ ph.T).T[:, :3]
            for vi in range(len(P)):
                k = int(np.argmax(Wt[vi]))
                if Wt[vi][k] < 0.5:
                    continue
                bone = int(J[vi][k])
                pts.setdefault(bone, []).append(world[vi])
    report = {}
    for bone in want or list(names.values()):
        bi = by_name.get(bone)
        if bi is None or bi not in pts:
            continue
        ci = kids.get(bi)
        p0 = W[bi][:3, 3]
        p1 = W[ci][:3, 3] if ci is not None else p0 + np.array([0, -0.01, 0])
        ax = p1 - p0
        L = float(np.linalg.norm(ax))
        if L < 1e-6:
            continue
        u = ax / L
        V = np.array(pts[bi]) - p0
        t = V @ u
        r = np.linalg.norm(V - t[:, None] * u[None, :], axis=1)
        keep = (t > 0.05 * L) & (t < 0.95 * L)
        r = r[keep] if keep.sum() > 20 else r
        report[bone] = {
            "len": round(L, 4),
            "n": int(len(r)),
            "r_p50": round(float(np.percentile(r, 50)), 4),
            "r_p90": round(float(np.percentile(r, 90)), 4),
            "r_max": round(float(r.max()), 4),
        }
    out = {"file": path, "bones": report}
    print(json.dumps(out, indent=1))
    if "--json" in sys.argv:
        p = sys.argv[sys.argv.index("--json") + 1]
        json.dump(out, open(p, "w"), indent=1)


if __name__ == "__main__":
    main()
