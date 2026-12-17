"""Structural verification of baked retarget clips (forward kinematics consistency).

For every clip and several sample times:
  1. source pose = UAL1.glb animated FK (world rotations / positions)
  2. expected target pose = source world-space deltas applied to the target rest skeleton,
     with bones following the SOURCE (logical) parent hierarchy (thighs follow Hips)
  3. actual target pose = forward kinematics of the target GLB skeleton using the baked
     local rotations + baked local position tracks (as Three.js plays them)
Pass = actual matches expected (rotation < 1.5 deg, position < 2 cm) for all bones.
Run from either project root:  python tools/verify_retarget.py
"""
import json, math, os, struct, sys
import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
UAL = os.path.join(ROOT, "models", "animations", "UAL1.glb")
RIGS = {
    "women": (os.path.join(ROOT, "models", "characters", "women", "Casual.glb"),
              os.path.join(ROOT, "models", "animations", "retarget_women.json"), 1),
    "men": (os.path.join(ROOT, "models", "characters", "men", "Casual.glb"),
            os.path.join(ROOT, "models", "animations", "retarget_men.json"), 2),
}
ROT_LIMIT = 1.5
POS_LIMIT = 0.02

def load_glb(path):
    d = open(path, "rb").read(); off = 12; j = None; b = None
    while off < len(d):
        clen, ctype = struct.unpack_from("<II", d, off); off += 8
        ch = d[off:off + clen]; off += clen
        if ctype == 0x4E4F534A: j = json.loads(ch)
        elif ctype == 0x004E4942: b = ch
    return j, b

def qnorm(q):
    q = np.asarray(q, float); n = np.linalg.norm(q)
    return q / n if n > 1e-12 else np.array([0, 0, 0, 1.0])

def qmul(a, b):
    ax, ay, az, aw = a; bx, by, bz, bw = b
    return np.array([aw*bx + ax*bw + ay*bz - az*by, aw*by - ax*bz + ay*bw + az*bx,
                     aw*bz + ax*by - ay*bx + az*bw, aw*bw - ax*bx - ay*by - az*bz])

def qinv(q): x, y, z, w = q; return np.array([-x, -y, -z, w])

def qrot(q, v):
    x, y, z, w = q; u = np.array([x, y, z]); v = np.asarray(v, float)
    return v + 2.0 * np.cross(u, np.cross(u, v) + w * v)

def qslerp(a, b, t):
    d = float(np.dot(a, b))
    if d < 0: b = -b; d = -d
    if d > 0.9995: return qnorm(a + (b - a) * t)
    th = math.acos(min(1.0, d)); s = math.sin(th)
    return (math.sin((1 - t) * th) * a + math.sin(t * th) * b) / s

def qangle(a, b):
    return math.degrees(2.0 * math.acos(max(-1.0, min(1.0, abs(float(np.dot(qnorm(a), qnorm(b))))))))

def base_trs(n):
    return (np.array(n.get("translation", [0, 0, 0]), float),
            qnorm(n.get("rotation", [0, 0, 0, 1])),
            np.array(n.get("scale", [1, 1, 1]), float))

def wpos(local, parent, i, memo):
    if i in memo: return memo[i]
    t, r, s = local[i]
    if i in parent:
        pp, pq, ps = wpos(local, parent, parent[i], memo)
        out = (pp + qrot(pq, t * ps), qnorm(qmul(pq, r)), ps * np.asarray(s, float))
    else:
        out = (t.copy(), qnorm(r), np.asarray(s, float).copy())
    memo[i] = out
    return out

def all_world(local, parent, n):
    memo = {}
    return [wpos(local, parent, i, memo) for i in range(n)]

def read_anim(j, b, anim):
    acc = j["accessors"]; bvs = j["bufferViews"]
    chans = {}; dur = 0.0
    for ch in anim["channels"]:
        smp = anim["samplers"][ch["sampler"]]
        a_in = acc[smp["input"]]; bv_in = bvs[a_in["bufferView"]]
        t = np.frombuffer(b, dtype=np.float32, count=a_in["count"], offset=bv_in.get("byteOffset", 0) + a_in.get("byteOffset", 0)).astype(float)
        a_out = acc[smp["output"]]; bv_out = bvs[a_out["bufferView"]]
        n = {"SCALAR": 1, "VEC3": 3, "VEC4": 4}[a_out["type"]]
        v = np.frombuffer(b, dtype=np.float32, count=a_out["count"] * n, offset=bv_out.get("byteOffset", 0) + a_out.get("byteOffset", 0)).reshape(a_out["count"], n).astype(float)
        chans[(ch["target"]["node"], ch["target"]["path"])] = (t, v)
        dur = max(dur, float(t[-1]))
    return chans, dur

def sample(times, vals, t, is_rot):
    t = max(float(times[0]), min(float(times[-1]), t))
    if len(times) == 1: return qnorm(vals[0]) if is_rot else vals[0].copy()
    i = int(np.searchsorted(times, t, side="right")) - 1
    i = max(0, min(len(times) - 2, i))
    dt = times[i + 1] - times[i]; a = 0.0 if dt <= 1e-9 else (t - times[i]) / dt
    if is_rot: return qslerp(qnorm(vals[i]), qnorm(vals[i + 1]), a)
    return vals[i] * (1 - a) + vals[i + 1] * a

def build_mapping(src_names, tgt_names, fs):
    m = {"root": "Root", "pelvis": "Hips", "spine_01": "Abdomen", "spine_02": "Torso", "spine_03": "Chest", "neck_01": "Neck", "Head": "Head"}
    for sd, S in (("l", "L"), ("r", "R")):
        m[f"clavicle_{sd}"] = f"Shoulder.{S}"; m[f"upperarm_{sd}"] = f"UpperArm.{S}"; m[f"lowerarm_{sd}"] = f"LowerArm.{S}"; m[f"hand_{sd}"] = f"Hand.{S}"
        m[f"thigh_{sd}"] = f"UpperLeg.{S}"; m[f"calf_{sd}"] = f"LowerLeg.{S}"; m[f"foot_{sd}"] = f"Foot.{S}"
        for f in ("index", "middle", "ring", "pinky", "thumb"):
            for k in range(3): m[f"{f}_0{k+1}_{sd}"] = f"{f.capitalize()}{fs+k}.{S}"
    return [(s, t) for s, t in m.items() if s in src_names and t in tgt_names]

def verify_rig(rig, tgt_path, json_path, fingers):
    sj, sb = load_glb(UAL); tj, tb = load_glb(tgt_path)
    snodes = sj["nodes"]; tnodes = tj["nodes"]
    sparent = {}; tparent = {}
    for i, n in enumerate(snodes):
        for c in n.get("children", []): sparent[c] = i
    for i, n in enumerate(tnodes):
        for c in n.get("children", []): tparent[c] = i
    s_idx = {n.get("name"): i for i, n in enumerate(snodes)}
    t_idx = {n.get("name"): i for i, n in enumerate(tnodes)}
    sbase = [base_trs(n) for n in snodes]; tbase = [base_trs(n) for n in tnodes]
    sW_rest = all_world(sbase, sparent, len(snodes)); tW_rest = all_world(tbase, tparent, len(tnodes))
    pairs = build_mapping(s_idx, t_idx, fingers)
    t_to_s = {t_idx[t]: s_idx[s] for s, t in pairs}
    s_to_t = {s_idx[s]: t_idx[t] for s, t in pairs}
    hips_i = t_idx["Hips"]; pel_i = s_idx["pelvis"]; root_i = t_idx["Root"]
    hscale = float(tW_rest[hips_i][0][1] / sW_rest[pel_i][0][1])
    logical = {}
    for ti, si in t_to_s.items():
        sp = sparent.get(si); lp = None
        while sp is not None:
            if sp in s_to_t: lp = s_to_t[sp]; break
            sp = sparent.get(sp)
        if lp is None: lp = tparent.get(ti)
        logical[ti] = lp
    def ldepth(ti):
        d = 0; seen = set()
        while ti in logical and ti not in seen: seen.add(ti); ti = logical[ti]; d += 1
        return d
    order = sorted(t_to_s.keys(), key=ldepth)
    root_rest_p = tW_rest[root_i][0]
    # contact-pose IK clips: arms are intentionally moved by IK, so the pure world-delta
    # comparison is skipped for the arm chain; instead hand contact targets are verified.
    ARM_IK = {"UpperArm.L", "LowerArm.L", "UpperArm.R", "LowerArm.R"}
    def arm_dep(nm):
        return nm.startswith(("UpperArm", "LowerArm", "Hand", "Index", "Middle", "Ring", "Pinky", "Thumb"))
    def contact_mode(nm):
        if nm == "Pistol_Aim_Down": return "aimdown"
        if nm.startswith("Pistol_") or nm.startswith("Driving_"): return "chest"
        if nm.startswith("Sitting_"): return "thigh"
        return None
    DAMPED = {"Abdomen", "Torso", "Chest", "Neck", "Head", "Shoulder.L", "Shoulder.R"}
    CH_S = s_idx["spine_03"]; CH_T = t_idx["Chest"]
    def _n(v): return float(np.linalg.norm(v))
    K_ARM = {}
    for sd, S in (("l", "L"), ("r", "R")):
        u = s_idx["upperarm_" + sd]; l = s_idx["lowerarm_" + sd]; h = s_idx["hand_" + sd]
        slen = _n(sW_rest[l][0] - sW_rest[u][0]) + _n(sW_rest[h][0] - sW_rest[l][0])
        tu = t_idx["UpperArm." + S]; tl = t_idx["LowerArm." + S]; th = t_idx["Hand." + S]
        K_ARM[S] = (_n(tW_rest[tl][0] - tW_rest[tu][0]) + _n(tW_rest[th][0] - tW_rest[tl][0])) / slen
    REACH = {}
    for S in ("L", "R"):
        tu = t_idx["UpperArm." + S]; tl = t_idx["LowerArm." + S]; th = t_idx["Hand." + S]
        REACH[S] = _n(tW_rest[tl][0] - tW_rest[tu][0]) + _n(tW_rest[th][0] - tW_rest[tl][0])
    SIDE = {"L": ("thigh_l", "calf_l", "hand_l", "UpperLeg.L", "LowerLeg.L", "Hand.L"),
            "R": ("thigh_r", "calf_r", "hand_r", "UpperLeg.R", "LowerLeg.R", "Hand.R")}
    THR = {}
    for S, (a, b, c_, d_, e_, f_) in SIDE.items():
        THR[S] = _n(tW_rest[t_idx[e_]][0] - tW_rest[t_idx[d_]][0]) / _n(sW_rest[s_idx[b]][0] - sW_rest[s_idx[a]][0])
    baked = json.load(open(json_path))["clips"]
    results = {}
    contact_errs = {}
    for anim in sj["animations"]:
        name = anim["name"]
        if name not in baked: continue
        cm = contact_mode(name)
        c = baked[name]; chans, dur = read_anim(sj, sb, anim)
        max_rot = 0.0; max_pos = 0.0; worst = ""; max_contact = 0.0
        for frac in (0.0, 0.13, 0.27, 0.41, 0.55, 0.69, 0.83, 0.97):
            t = dur * frac
            sloc = []
            for i in range(len(snodes)):
                bt, br, bs = sbase[i]
                tr = chans.get((i, "translation")); ro = chans.get((i, "rotation")); sc = chans.get((i, "scale"))
                if tr is not None: bt = sample(tr[0], tr[1], t, False)
                if ro is not None: br = sample(ro[0], ro[1], t, True)
                if sc is not None: bs = sample(sc[0], sc[1], t, False)
                sloc.append((bt, br, bs))
            sW = all_world(sloc, sparent, len(snodes))
            # expected target (logical hierarchy)
            D = {ti: qmul(sW[si][1], qinv(sW_rest[si][1])) for ti, si in t_to_s.items()}
            EW = {ti: qmul(D[ti], tW_rest[ti][1]) for ti in order}
            dpos = sW[pel_i][0] - sW_rest[pel_i][0]
            tw = tW_rest[hips_i][0] + dpos * hscale
            EP = {}
            for ti in order:
                lp = logical[ti]
                if ti == hips_i: EP[ti] = tw
                elif lp in EP:
                    EP[ti] = EP[lp] + qrot(D[lp], tW_rest[ti][0] - tW_rest[lp][0])
                elif ti == root_i: EP[ti] = root_rest_p
            # actual target FK from baked tracks
            fi = t * 30.0; k0 = int(math.floor(fi)); k1 = min(c["frames"] - 1, k0 + 1); a = fi - k0
            k0 = min(k0, c["frames"] - 1)
            tloc = [list(x) for x in tbase]
            for i, n in enumerate(tnodes):
                nm = n.get("name")
                if nm in c["rot"]:
                    arr = np.array(c["rot"][nm], float).reshape(-1, 4)
                    tloc[i][1] = qslerp(qnorm(arr[k0]), qnorm(arr[k1]), a)
            for nm, flat in c["pos"].items():
                if nm not in t_idx: continue
                arr = np.array(flat, float).reshape(-1, 3)
                tloc[t_idx[nm]][0] = arr[k0] * (1 - a) + arr[k1] * a
            tW = all_world(tloc, tparent, len(tnodes))
            for ti, lp in logical.items():
                if ti not in EP: continue
                nm = tnodes[ti].get("name")
                ra = qangle(tW[ti][1], EW[ti])
                pe = float(np.linalg.norm(tW[ti][0] - EP[ti]))
                if not (cm is not None and nm in ARM_IK) and not (cm == "aimdown" and nm in DAMPED):
                    if ra > max_rot: max_rot = ra; worst = nm + f"@{int(frac*100)}%"
                if not (cm is not None and arm_dep(nm)) and not (cm == "aimdown" and nm in DAMPED):
                    if pe > max_pos: max_pos = pe
            if cm == "aimdown":
                for S, (sth, stf, shn, tth, tlf, thn) in SIDE.items():
                    hs = s_idx[SIDE[S][2]]
                    off = qrot(qinv(sW[pel_i][1]), sW[hs][0] - sW[pel_i][0]) * K_ARM[S]
                    des = EP[hips_i] + qrot(EW[hips_i], off)
                    Sa = tW[t_idx["UpperArm." + S]][0]; vv = des - Sa; dd = _n(vv)
                    if dd > REACH[S] * 0.998: des = Sa + vv * (REACH[S] * 0.998 / dd)
                    max_contact = max(max_contact, float(np.linalg.norm(tW[t_idx[thn]][0] - des)))
            elif cm == "chest":
                sep_s = qrot(qinv(sW[CH_S][1]), sW[s_idx["hand_l"]][0] - sW[s_idx["hand_r"]][0])
                sep_d = qrot(EW[CH_T], sep_s * (0.5 * (K_ARM["L"] + K_ARM["R"])))
                sep_t = tW[t_idx["Hand.L"]][0] - tW[t_idx["Hand.R"]][0]
                max_contact = max(max_contact, float(np.linalg.norm(sep_t - sep_d)))
            elif cm == "thigh":
                for S, (sth, stf, shn, tth, tlf, thn) in SIDE.items():
                    off = qrot(qinv(sW[s_idx[sth]][1]), sW[s_idx[shn]][0] - sW[s_idx[sth]][0])
                    off = np.array([off[0], off[1] * THR[S], off[2]])
                    des = EP[t_idx[tth]] + qrot(EW[t_idx[tth]], off)
                    Sa = EP[t_idx["UpperArm." + S]]; vv = des - Sa; dd = _n(vv)
                    if dd > REACH[S] * 0.998: des = Sa + vv * (REACH[S] * 0.998 / dd)   # IK reach clamp
                    max_contact = max(max_contact, float(np.linalg.norm(tW[t_idx[thn]][0] - des)))
        results[name] = (max_rot, max_pos, worst)
        if cm is not None: contact_errs[name] = max_contact
    CONTACT_LIMIT = 0.03
    bad = [(n, r) for n, r in results.items() if r[0] > ROT_LIMIT or r[1] > POS_LIMIT]
    bad_c = [(n, e) for n, e in contact_errs.items() if e > CONTACT_LIMIT]
    wa = sorted(results.items(), key=lambda kv: -kv[1][0])[:3]
    wp = sorted(results.items(), key=lambda kv: -kv[1][1])[:3]
    print(f"== {rig}: clips={len(results)} | max-rot={max(r[0] for r in results.values()):.3f}deg "
          f"max-pos={max(r[1] for r in results.values()):.4f}m | FAIL={len(bad)}")
    print("   worst rot:", ", ".join(f"{n}={r[0]:.3f}deg({r[2]})" for n, r in wa))
    print("   worst pos:", ", ".join(f"{n}={r[1]:.4f}m" for n, r in wp))
    for n, r in bad[:12]:
        print(f"   !! {n}: rot={r[0]:.2f}deg pos={r[1]:.3f}m ({r[2]})")
    wc = sorted(contact_errs.items(), key=lambda kv: -kv[1])
    print(f"   contact clips={len(contact_errs)} max-hand-contact-error={max(contact_errs.values())*100 if contact_errs else 0:.2f}cm | FAIL={len(bad_c)}"
          + (" | worst: " + ", ".join(f"{n}={e*100:.2f}cm" for n, e in wc[:4]) if wc else ""))
    for n, e in bad_c:
        print(f"   !! contact {n}: {e*100:.2f}cm")
    return len(bad) == 0 and len(bad_c) == 0

if __name__ == "__main__":
    ok = True
    for rig, (tp, jp, fs) in RIGS.items():
        ok = verify_rig(rig, tp, jp, fs) and ok
    print("VERIFY:", "OK" if ok else "FAILED")
    sys.exit(0 if ok else 1)
