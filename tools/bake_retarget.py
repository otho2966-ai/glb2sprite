"""Retarget UAL1 clips onto the 51-joint (women) and 49-joint (men) modular
Quaternius skeletons and write compact JSON clips.

Method: world-space rest-pose delta. For each mapped bone:
    D(t)   = R_src_world(t) * inv(R_src_world_rest)
    R_tgt_world(t) = D(t) * R_tgt_world_rest
    R_tgt_local(t) = inv(R_tgt_parent_world(t)) * R_tgt_world(t)
Hips translation follows the source pelvis world offset scaled by the
target/source hip height ratio so feet stay planted for each rig height.
"""
import json, math, os, struct, sys
import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "models", "animations", "UAL1.glb")
TARGETS = {
    "women": os.path.join(ROOT, "models", "characters", "women", "Casual.glb"),
    "men": os.path.join(ROOT, "models", "characters", "men", "Casual.glb"),
}
OUT = os.path.join(ROOT, "models", "animations")
FPS = 30

def load_glb(path):
    d = open(path, "rb").read()
    assert d[:4] == b"glTF"
    off = 12; j = None; b = None
    while off < len(d):
        clen, ctype = struct.unpack_from("<II", d, off); off += 8
        chunk = d[off:off + clen]; off += clen
        if ctype == 0x4E4F534A: j = json.loads(chunk)
        elif ctype == 0x004E4942: b = chunk
    return j, b

def acc_read(j, b, idx):
    a = j["accessors"][idx]; bv = j["bufferViews"][a["bufferView"]]
    n = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}[a["type"]]
    ct = a["componentType"]
    assert ct == 5126, ct
    off = bv.get("byteOffset", 0) + a.get("byteOffset", 0)
    if bv.get("byteStride", 4 * n) == 4 * n:
        arr = np.frombuffer(b, dtype=np.float32, count=a["count"] * n, offset=off)
    else:
        st = bv["byteStride"]
        arr = np.stack([np.frombuffer(b, dtype=np.float32, count=n, offset=off + i * st) for i in range(a["count"])])
    return np.array(arr.reshape(a["count"], n), dtype=np.float64)

_CTYPE = {5120: ("b", 1), 5121: ("B", 1), 5122: ("h", 2), 5123: ("H", 2), 5125: ("I", 4), 5126: ("f", 4)}
_NCOMP = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}

def acc_read_any(j, b, idx):
    """Like acc_read but also accepts the integer accessors used by JOINTS_0."""
    a = j["accessors"][idx]; bv = j["bufferViews"][a["bufferView"]]
    n = _NCOMP[a["type"]]; fmt, size = _CTYPE[a["componentType"]]
    base = bv.get("byteOffset", 0) + a.get("byteOffset", 0)
    stride = bv.get("byteStride", size * n)
    rows = [struct.unpack_from("<" + fmt * n, b, base + i * stride) for i in range(a["count"])]
    arr = np.array(rows, dtype=np.float64)
    if a.get("normalized"):
        div = 255.0 if a["componentType"] == 5121 else (65535.0 if a["componentType"] == 5123 else 1.0)
        arr = arr / div
    return arr

def world_matrices(j):
    """Rest-pose world matrices for every node (rest pose == bind pose for these assets)."""
    nodes = j["nodes"]
    parent = {}
    for i, n in enumerate(nodes):
        for c in n.get("children", []):
            parent[c] = i
    Wm = {}
    def calc(i):
        if i in Wm: return Wm[i]
        t, r, s = local_from_node(nodes[i])
        m = np.eye(4); m[:3, :3] = q_to_mat(r) * np.asarray(s)[None, :]; m[:3, 3] = t
        if i in parent: m = calc(parent[i]) @ m
        Wm[i] = m; return m
    for i in range(len(nodes)):
        calc(i)
    return Wm

def limb_radii(j, b, bones, min_w=0.3):
    """Median radial extent of the skin around each bone axis (thigh thickness, etc.).

    bones: {name: child_name or None}. Returns {name: (radius, length)}.
    The offset used by contact poses is expressed in *source* bone space, so without this
    the hand lands at the source limb's surface radius - inside a thicker target limb.
    """
    nodes = j["nodes"]
    Wm = world_matrices(j)
    idx = {n.get("name"): i for i, n in enumerate(nodes)}
    # dominant joint per vertex, accumulated across every skinned primitive
    buckets = {}
    for ni, n in enumerate(nodes):
        if "mesh" not in n: continue
        M = Wm[ni]
        for prim in j["meshes"][n["mesh"]]["primitives"]:
            at = prim.get("attributes", {})
            if "JOINTS_0" not in at or "WEIGHTS_0" not in at: continue
            P = acc_read_any(j, b, at["POSITION"])
            Jt = acc_read_any(j, b, at["JOINTS_0"]).astype(int)
            Wt = acc_read_any(j, b, at["WEIGHTS_0"])
            ph = np.hstack([P, np.ones((len(P), 1))])
            world = (M @ ph.T).T[:, :3]
            k = np.argmax(Wt, axis=1); dom = Jt[np.arange(len(P)), k]; mx = Wt[np.arange(len(P)), k]
            for bi in np.unique(dom):
                sel = (dom == bi) & (mx >= min_w)
                if sel.sum() >= 8:
                    buckets.setdefault(int(bi), []).extend(world[sel])
    out = {}
    for name, child in bones.items():
        bi = idx.get(name); ci = idx.get(child) if child else None
        if bi is None or bi not in buckets: continue
        p0 = Wm[bi][:3, 3]; p1 = Wm[ci][:3, 3] if ci is not None else p0
        ax = p1 - p0; L = float(np.linalg.norm(ax))
        if L < 1e-6: continue
        u = ax / L
        V = np.array(buckets[bi]) - p0
        t = V @ u
        r = np.linalg.norm(V - t[:, None] * u[None, :], axis=1)
        keep = (t > 0.08 * L) & (t < 0.92 * L)
        if keep.sum() >= 8: r = r[keep]
        out[name] = (float(np.percentile(r, 50)), L)
    return out


# ---------- quaternion helpers (x,y,z,w) ----------
def qnorm(q):
    q = np.asarray(q, float); n = np.linalg.norm(q)
    return q / n if n > 1e-12 else np.array([0, 0, 0, 1.0])

def qmul(a, b):
    ax, ay, az, aw = a; bx, by, bz, bw = b
    return np.array([aw*bx + ax*bw + ay*bz - az*by,
                     aw*by - ax*bz + ay*bw + az*bx,
                     aw*bz + ax*by - ay*bx + az*bw,
                     aw*bw - ax*bx - ay*by - az*bz])

def qinv(q):
    x, y, z, w = q
    return np.array([-x, -y, -z, w])

def qrot(q, v):
    x, y, z, w = q; u = np.array([x, y, z]); v = np.asarray(v, float)
    return v + 2.0 * np.cross(u, np.cross(u, v) + w * v)

def qslerp(a, b, t):
    d = float(np.dot(a, b))
    if d < 0: b = -b; d = -d
    if d > 0.9995: return qnorm(a + (b - a) * t)
    th = math.acos(min(1.0, d)); s = math.sin(th)
    return (math.sin((1 - t) * th) * a + math.sin(t * th) * b) / s

def mat_to_q(m):
    m = np.asarray(m, float)
    tr = m[0, 0] + m[1, 1] + m[2, 2]
    if tr > 0:
        s = math.sqrt(tr + 1.0) * 2
        w = 0.25 * s; x = (m[2, 1] - m[1, 2]) / s; y = (m[0, 2] - m[2, 0]) / s; z = (m[1, 0] - m[0, 1]) / s
    elif m[0, 0] > m[1, 1] and m[0, 0] > m[2, 2]:
        s = math.sqrt(1.0 + m[0, 0] - m[1, 1] - m[2, 2]) * 2
        w = (m[2, 1] - m[1, 2]) / s; x = 0.25 * s; y = (m[0, 1] + m[1, 0]) / s; z = (m[0, 2] + m[2, 0]) / s
    elif m[1, 1] > m[2, 2]:
        s = math.sqrt(1.0 + m[1, 1] - m[0, 0] - m[2, 2]) * 2
        w = (m[0, 2] - m[2, 0]) / s; x = (m[0, 1] + m[1, 0]) / s; y = 0.25 * s; z = (m[1, 2] + m[2, 1]) / s
    else:
        s = math.sqrt(1.0 + m[2, 2] - m[0, 0] - m[1, 1]) * 2
        w = (m[1, 0] - m[0, 1]) / s; x = (m[0, 2] + m[2, 0]) / s; y = (m[1, 2] + m[2, 1]) / s; z = 0.25 * s
    return qnorm([x, y, z, w])

def q_to_mat(q):
    x, y, z, w = q
    return np.array([[1-2*(y*y+z*z), 2*(x*y-z*w), 2*(x*z+y*w)],
                     [2*(x*y+z*w), 1-2*(x*x+z*z), 2*(y*z-x*w)],
                     [2*(x*z-y*w), 2*(y*z+x*w), 1-2*(x*x+y*y)]])

def trs_matrix(t, r, s):
    m = np.eye(4); m[:3, :3] = q_to_mat(r) * np.asarray(s)[None, :]; m[:3, 3] = t
    return m

def local_from_node(n):
    if "matrix" in n:
        m = np.array(n["matrix"], float).reshape(4, 4, order="F")
        R = m[:3, :3].copy(); sc = np.linalg.norm(R, axis=0); R = R / sc[None, :]
        return m[:3, 3].copy(), mat_to_q(R), sc
    t = np.array(n.get("translation", [0, 0, 0]), float)
    r = qnorm(n.get("rotation", [0, 0, 0, 1]))
    s = np.array(n.get("scale", [1, 1, 1]), float)
    return t, r, s

def skeleton(j):
    nodes = j["nodes"]
    parent = {}
    for i, n in enumerate(nodes):
        for c in n.get("children", []):
            parent[c] = i
    base = [local_from_node(n) for n in nodes]
    return nodes, parent, base

def world_of(nodes, parent, local):
    """local: list of (t,r,s). Returns list of (pos, quat, world_scale)."""
    W = [None] * len(nodes)
    def calc(i):
        if W[i] is not None: return W[i]
        t, r, s = local[i]
        if i in parent:
            pp, pq, ps = calc(parent[i])
            pos = pp + qrot(pq, t * ps)
            q = qnorm(qmul(pq, r))
            sc = ps * np.asarray(s, float)
        else:
            pos = t.copy(); q = qnorm(r); sc = np.asarray(s, float).copy()
        W[i] = (pos, q, sc); return W[i]
    for i in range(len(nodes)):
        calc(i)
    return W

def build_mapping(src_j, tgt_j, fingers_start):
    src_names = {n.get("name"): i for i, n in enumerate(src_j["nodes"])}
    tgt_names = {n.get("name"): i for i, n in enumerate(tgt_j["nodes"])}
    m = {"root": "Root", "pelvis": "Hips", "spine_01": "Abdomen", "spine_02": "Torso",
         "spine_03": "Chest", "neck_01": "Neck", "Head": "Head"}
    for sd, S in (("l", "L"), ("r", "R")):
        m[f"clavicle_{sd}"] = f"Shoulder.{S}"
        m[f"upperarm_{sd}"] = f"UpperArm.{S}"
        m[f"lowerarm_{sd}"] = f"LowerArm.{S}"
        m[f"hand_{sd}"] = f"Hand.{S}"
        m[f"thigh_{sd}"] = f"UpperLeg.{S}"
        m[f"calf_{sd}"] = f"LowerLeg.{S}"
        m[f"foot_{sd}"] = f"Foot.{S}"
        for f in ("index", "middle", "ring", "pinky", "thumb"):
            for k in range(3):
                m[f"{f}_0{k+1}_{sd}"] = f"{f.capitalize()}{fingers_start + k}.{S}"
    pairs = []
    for s, t in m.items():
        if s in src_names and t in tgt_names:
            pairs.append((t, s))
        else:
            print("  ! unmapped", s, "->", t)
    return pairs

def depth_of(nodes, parent, i):
    d = 0
    while i in parent:
        i = parent[i]; d += 1
    return d

def sample_channel(times, vals, t, is_rot):
    n = len(times)
    if n == 1 or t <= times[0]: return (qnorm(vals[0]) if is_rot else vals[0].copy())
    if t >= times[-1]: return (qnorm(vals[-1]) if is_rot else vals[-1].copy())
    i = int(np.searchsorted(times, t, side="right")) - 1
    i = max(0, min(n - 2, i))
    dt = times[i + 1] - times[i]
    a = 0.0 if dt <= 1e-9 else (t - times[i]) / dt
    if is_rot: return qslerp(qnorm(vals[i]), qnorm(vals[i + 1]), a)
    return vals[i] * (1 - a) + vals[i + 1] * a

def quat_from_to(a, b):
    a = np.asarray(a, float); b = np.asarray(b, float)
    a = a / np.linalg.norm(a); b = b / np.linalg.norm(b)
    d = float(np.dot(a, b))
    if d > 0.999999: return np.array([0.0, 0.0, 0.0, 1.0])
    if d < -0.999999:
        ax = np.cross(a, np.array([0.0, 1.0, 0.0]))
        if np.linalg.norm(ax) < 1e-6: ax = np.cross(a, np.array([1.0, 0.0, 0.0]))
        ax = ax / np.linalg.norm(ax)
        return np.array([ax[0], ax[1], ax[2], 0.0])
    c = np.cross(a, b)
    return qnorm(np.array([c[0], c[1], c[2], 1.0 + d]))

def ik_two_bone(S, T, L1, L2, hint):
    """Analytic 2-bone IK: return (elbow_pos, clamped_wrist_pos) or None."""
    S = np.asarray(S, float); T = np.asarray(T, float)
    v = T - S; d = float(np.linalg.norm(v))
    if d < 1e-6: return None
    dmax = (L1 + L2) * 0.998; dmin = abs(L1 - L2) + 0.004
    if d > dmax: T = S + v * (dmax / d); v = T - S; d = dmax
    elif d < dmin: T = S + v * (dmin / d); v = T - S; d = dmin
    dirv = v / d
    a = (L1 * L1 + d * d - L2 * L2) / (2.0 * d)
    h = math.sqrt(max(0.0, L1 * L1 - a * a))
    w = np.asarray(hint, float) - S
    w = w - dirv * float(np.dot(w, dirv))
    n = float(np.linalg.norm(w))
    if n < 1e-6:
        w = np.cross(dirv, np.array([0.0, 1.0, 0.0])); n = float(np.linalg.norm(w))
        if n < 1e-6:
            w = np.cross(dirv, np.array([1.0, 0.0, 0.0])); n = float(np.linalg.norm(w))
    E = S + dirv * a + (w / n) * h
    return E, T

def bake(target_key, path, fingers_start):
    sj, sb = load_glb(SRC)
    tj, tb = load_glb(path)
    snodes, sparent, sbase = skeleton(sj)
    tnodes, tparent, tbase = skeleton(tj)
    sW_rest = world_of(snodes, sparent, sbase)
    tW_rest = world_of(tnodes, tparent, tbase)
    t_idx = {n.get("name"): i for i, n in enumerate(tnodes)}
    s_idx = {n.get("name"): i for i, n in enumerate(snodes)}
    pairs = build_mapping(sj, tj, fingers_start)
    t_to_s = {t_idx[t]: s_idx[s] for t, s in pairs}
    s_to_t = {s_idx[s]: t_idx[t] for t, s in pairs}
    hips_i = t_idx["Hips"]; pelvis_i = s_idx["pelvis"]
    hips_rest_p, _, _ = tW_rest[hips_i]
    pelvis_rest_p, _, _ = sW_rest[pelvis_i]
    root_i = t_idx["Root"]
    root_rest_p, _, root_rest_s = tW_rest[root_i]
    hscale = float(hips_rest_p[1] / pelvis_rest_p[1])

    # Logical (source-mapped) parents; mis-parented bones (female thighs under Root) get
    # local position tracks so they follow Hips, while local rotations always use the
    # ACTUAL glTF parent chain so Three.js reproduces the desired world rotations.
    logical_parent = {}
    for ti, si in t_to_s.items():
        sp = sparent.get(si); lp = None
        while sp is not None:
            if sp in s_to_t: lp = s_to_t[sp]; break
            sp = sparent.get(sp)
        if lp is None: lp = tparent.get(ti)
        logical_parent[ti] = lp

    def lorder(ti):
        d = 0; seen = set()
        while ti in logical_parent and ti not in seen:
            seen.add(ti); ti = logical_parent[ti]; d += 1
        return d

    order = sorted(t_to_s.keys(), key=lorder)
    order_actual = sorted(t_to_s.keys(), key=lambda i: depth_of(tnodes, tparent, i))
    mis_parented = [ti for ti in order if tparent.get(ti) != logical_parent[ti]]

    # ---- contact-pose IK setup: hands pinned to grip / thighs / steering wheel ----
    def arm_setup(side):
        up = t_idx["UpperArm." + side]; low = t_idx["LowerArm." + side]; hand = t_idx["Hand." + side]
        L1 = float(np.linalg.norm(tW_rest[low][0] - tW_rest[up][0]))
        L2 = float(np.linalg.norm(tW_rest[hand][0] - tW_rest[low][0]))
        lu = qrot(qinv(tW_rest[up][1]), tW_rest[low][0] - tW_rest[up][0]); lu = lu / np.linalg.norm(lu)
        lf = qrot(qinv(tW_rest[low][1]), tW_rest[hand][0] - tW_rest[low][0]); lf = lf / np.linalg.norm(lf)
        return dict(up=up, low=low, hand=hand, L1=L1, L2=L2, loc_u=lu, loc_f=lf)

    ARMS = {"L": arm_setup("L"), "R": arm_setup("R")}
    def src_arm_len(sd):
        u = s_idx["upperarm_" + sd.lower()]; l = s_idx["lowerarm_" + sd.lower()]; h = s_idx["hand_" + sd.lower()]
        return float(np.linalg.norm(sW_rest[l][0] - sW_rest[u][0]) + np.linalg.norm(sW_rest[h][0] - sW_rest[l][0]))
    K_ARM = {sd: (ARMS[sd]["L1"] + ARMS[sd]["L2"]) / src_arm_len(sd) for sd in ("L", "R")}
    CHEST_S = s_idx["spine_03"]; CHEST_T = t_idx["Chest"]
    SIDE_SRC = {"L": ("thigh_l", "calf_l", "hand_l"), "R": ("thigh_r", "calf_r", "hand_r")}
    SIDE_TGT = {"L": ("UpperLeg.L", "LowerLeg.L", "Hand.L"), "R": ("UpperLeg.R", "LowerLeg.R", "Hand.R")}
    THR_RATIO = {}
    for sd in ("L", "R"):
        sth, stf, sh = [s_idx[x] for x in SIDE_SRC[sd]]
        tth, tlf, th = [t_idx[x] for x in SIDE_TGT[sd]]
        THR_RATIO[sd] = float(np.linalg.norm(tW_rest[tlf][0] - tW_rest[tth][0]) / np.linalg.norm(sW_rest[stf][0] - sW_rest[sth][0]))
    # Thigh *thickness* ratio. The hand contacts of Sitting_* are expressed relative to the source
    # thigh; the modular bodies are ~25% thicker, so the same radial offset buries the wrist and the
    # forearm grinds through the leg. Scale the radial part by the measured radius ratio and add a
    # clearance so the wrist lands just above the target surface.
    src_rad = limb_radii(sj, sb, {"thigh_l": "calf_l", "thigh_r": "calf_r"})
    tgt_rad = limb_radii(tj, tb, {"UpperLeg.L": "LowerLeg.L", "UpperLeg.R": "LowerLeg.R"})
    RAD_RATIO, THIGH_CLEAR = {}, 0.015
    for sd in ("L", "R"):
        sr = src_rad.get("thigh_" + sd.lower(), (None, None))[0]
        tr = tgt_rad.get("UpperLeg." + sd, (None, None))[0]
        RAD_RATIO[sd] = (tr / sr) if (sr and tr) else 1.0
    latL = qrot(tW_rest[hips_i][1], np.array([1.0, 0.0, 0.0]))
    OUT_SIGN = {}
    for sd in ("L", "R"):
        up_t = t_idx["UpperArm." + sd]
        OUT_SIGN[sd] = 1.0 if float(np.dot(tW_rest[up_t][0] - tW_rest[hips_i][0], latL)) > 0 else -1.0
    # Pistol_Aim_Down in UAL1 is an extreme folded-over twist; for the slim target rigs we damp the
    # spine/neck twist (~40%) and re-solve the arms from hip-frame hand targets so it reads as a
    # natural standing "aim down" instead of a contorted ball.
    CONTACT = [("Pistol_Aim_Down", "aimdown"), ("Pistol_", "chest"), ("Sitting_", "thigh"), ("Driving_", "chest")]
    def contact_mode(nm):
        for pref, md in CONTACT:
            if nm.startswith(pref): return md
        return None

    print(f"[{target_key}] bones={len(pairs)} hip_scale={hscale:.4f} hips_rest={np.round(hips_rest_p,3)}"
          + (f" mis-parented={[tnodes[i].get('name') for i in mis_parented]}" if mis_parented else "")
          + f" arm-k=L:{K_ARM['L']:.3f}/R:{K_ARM['R']:.3f} thigh-ratio=L:{THR_RATIO['L']:.3f}/R:{THR_RATIO['R']:.3f}")

    clips_out = {}
    for anim in sj["animations"]:
        name = anim["name"]
        mode = contact_mode(name)
        chans = {}
        dur = 0.0
        for ch in anim["channels"]:
            smp = anim["samplers"][ch["sampler"]]
            times = acc_read(sj, sb, smp["input"]).reshape(-1)
            vals = acc_read(sj, sb, smp["output"])
            dur = max(dur, float(times[-1]))
            chans[(ch["target"]["node"], ch["target"]["path"])] = (times, vals)
        nframes = int(round(dur * FPS)) + 1
        track_rot = {tnodes[i].get("name"): [] for i in order_actual}
        track_pos = {"Hips": []}
        for ti in mis_parented:
            track_pos[tnodes[ti].get("name")] = []
        prev = {}
        for fi in range(nframes):
            t = min(dur, fi / FPS)
            sloc = []
            for i in range(len(snodes)):
                bt, br, bs = sbase[i]
                tr = chans.get((i, "translation")); ro = chans.get((i, "rotation")); sc = chans.get((i, "scale"))
                if tr is not None: bt = sample_channel(tr[0], tr[1], t, False)
                if ro is not None: br = sample_channel(ro[0], ro[1], t, True)
                if sc is not None: bs = sample_channel(sc[0], sc[1], t, False)
                sloc.append((bt, br, bs))
            sW = world_of(snodes, sparent, sloc)
            dpos = sW[pelvis_i][0] - pelvis_rest_p
            tw = hips_rest_p + dpos * hscale

            D_w = {}; EW = {}
            for ti in order:
                si = t_to_s[ti]
                D = qmul(sW[si][1], qinv(sW_rest[si][1]))
                D_w[ti] = D
                EW[ti] = qmul(D, tW_rest[ti][1])
            if mode == "aimdown":
                QI = np.array([0.0, 0.0, 0.0, 1.0])
                for ti in order:
                    nm = tnodes[ti].get("name")
                    sf = 0.35 if nm in ("Abdomen", "Torso", "Chest") else (0.5 if nm in ("Neck", "Head", "Shoulder.L", "Shoulder.R") else None)
                    if sf is not None:
                        Dm = qslerp(QI, D_w[ti], sf)
                        D_w[ti] = Dm
                        EW[ti] = qmul(Dm, tW_rest[ti][1])
            comp_pos = {}
            for ti in order:
                lp = logical_parent[ti]
                if ti == hips_i:
                    comp_pos[ti] = tw.copy()
                elif lp in comp_pos:
                    rest_off = tW_rest[ti][0] - tW_rest[lp][0]
                    comp_pos[ti] = comp_pos[lp] + qrot(D_w[lp], rest_off)

            # contact-pose IK: move both wrists to body-relative contact targets, keep grip
            if mode is not None:
                cs_p, cs_q = sW[CHEST_S][0], sW[CHEST_S][1]
                ct_p, ct_q = comp_pos[CHEST_T], EW[CHEST_T]
                solved = {}
                for sd in ("L", "R"):
                    arm = ARMS[sd]
                    S = comp_pos[arm["up"]]; hint = comp_pos[arm["low"]]
                    if mode == "chest":
                        hs = s_idx[SIDE_SRC[sd][2]]
                        off = qrot(qinv(cs_q), sW[hs][0] - cs_p)
                        T = ct_p + qrot(ct_q, off * K_ARM[sd])
                    elif mode == "aimdown":
                        hs = s_idx[SIDE_SRC[sd][2]]; es = s_idx[SIDE_SRC[sd][1]]
                        pq_i = qinv(sW[pelvis_i][1])
                        T = tw + qrot(EW[hips_i], qrot(pq_i, sW[hs][0] - sW[pelvis_i][0]) * K_ARM[sd])
                        hint = tw + qrot(EW[hips_i], qrot(pq_i, sW[es][0] - sW[pelvis_i][0]) * K_ARM[sd])
                    else:
                        sth, _, hsn = [s_idx[x] for x in SIDE_SRC[sd]]
                        tth = t_idx[SIDE_TGT[sd][0]]
                        off = qrot(qinv(sW[sth][1]), sW[hsn][0] - sW[sth][0])
                        perp = np.array([off[0], 0.0, off[2]])
                        dp = float(np.linalg.norm(perp))
                        if dp > 1e-4:
                            perp = perp * ((dp * RAD_RATIO[sd] + THIGH_CLEAR) / dp)
                        off = np.array([perp[0], off[1] * THR_RATIO[sd], perp[2]])
                        T = comp_pos[tth] + qrot(EW[tth], off)
                        # keep the upper arm outside the hip so the forearm approaches from
                        # the outer side instead of slicing across the thigh
                        hint = comp_pos[arm["low"]] + qrot(EW[hips_i], np.array([OUT_SIGN[sd], 0.0, 0.0])) * 0.06
                    res = ik_two_bone(S, T, arm["L1"], arm["L2"], hint)
                    if res is not None: solved[sd] = (arm, S, res[0], res[1])
                for sd, (arm, S, E, T2) in solved.items():
                    up, low = arm["up"], arm["low"]
                    nu = E - S; nu = nu / np.linalg.norm(nu)
                    nf = T2 - E; nf = nf / np.linalg.norm(nf)
                    ou = qrot(EW[up], arm["loc_u"]); of = qrot(EW[low], arm["loc_f"])
                    EW[up] = qnorm(qmul(quat_from_to(ou, nu), EW[up]))
                    EW[low] = qnorm(qmul(quat_from_to(of, nf), EW[low]))

            act_q = {}
            for ti in order_actual:
                desired = EW[ti]
                ap = tparent.get(ti)
                pw = act_q[ap] if ap in act_q else (tW_rest[ap][1] if ap is not None else np.array([0, 0, 0, 1.0]))
                loc = qnorm(qmul(qinv(pw), desired))
                if ti in prev and float(np.dot(prev[ti], loc)) < 0: loc = -loc
                prev[ti] = loc
                act_q[ti] = desired
                track_rot[tnodes[ti].get("name")].append([round(float(x), 4) for x in loc])
            root_q = EW[root_i]
            lpos = qrot(qinv(root_q), tw - root_rest_p) / root_rest_s
            track_pos["Hips"].append([round(float(x), 5) for x in lpos])
            for ti in mis_parented:
                ap = tparent.get(ti)
                if ap in EW:
                    pw_q, pw_p, pw_s = EW[ap], comp_pos.get(ap, tW_rest[ap][0]), tW_rest[ap][2]
                else:
                    pw_q, pw_p, pw_s = tW_rest[ap][1], tW_rest[ap][0], tW_rest[ap][2]
                lpos_b = qrot(qinv(pw_q), comp_pos[ti] - pw_p) / pw_s
                track_pos[tnodes[ti].get("name")].append([round(float(x), 5) for x in lpos_b])
        clips_out[name] = {"duration": round(dur, 4), "frames": nframes,
                           "rot": {k: [c for f in v for c in f] for k, v in track_rot.items()},
                           "pos": {k: [c for f in v for c in f] for k, v in track_pos.items()}}
    out = os.path.join(OUT, f"retarget_{target_key}.json")
    json.dump({"fps": FPS, "source": "UAL1", "clips": clips_out}, open(out, "w"))
    print(f"[{target_key}] wrote {out} clips={len(clips_out)} size={os.path.getsize(out)/1e6:.2f}MB")

if __name__ == "__main__":
    bake("women", TARGETS["women"], 1)
    bake("men", TARGETS["men"], 2)
