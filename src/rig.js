import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';

export const DIRECTIONS = [
  { yaw: 0, label: '正面（朝向镜头）' },
  { yaw: 45, label: '右前 45°' },
  { yaw: 90, label: '右侧 90°' },
  { yaw: 135, label: '右后 135°' },
  { yaw: 180, label: '背面 180°' },
  { yaw: 225, label: '左后 225°' },
  { yaw: 270, label: '左侧 270°' },
  { yaw: 315, label: '左前 315°' },
];

export function sanitizeName(n) { return THREE.PropertyBinding.sanitizeNodeName(n); }

export function sanitizeBoneNames(root) {
  root.traverse((o) => { if (o.isBone) o.name = sanitizeName(o.name); });
}

/** Build AnimationClips from a baked retarget JSON (see tools/bake_retarget.py). */
export function buildRetargetClips(json) {
  const fps = json.fps;
  const clips = {};
  for (const [name, c] of Object.entries(json.clips)) {
    const n = c.frames;
    const times = new Float32Array(n);
    for (let i = 0; i < n; i++) times[i] = i / fps;
    const tracks = [];
    for (const [bone, flat] of Object.entries(c.rot)) {
      tracks.push(new THREE.QuaternionKeyframeTrack(sanitizeName(bone) + '.quaternion', times, new Float32Array(flat)));
    }
    for (const [bone, flat] of Object.entries(c.pos)) {
      tracks.push(new THREE.VectorKeyframeTrack(sanitizeName(bone) + '.position', times, new Float32Array(flat)));
    }
    clips[name] = new THREE.AnimationClip(name, (n - 1) / fps, tracks);
  }
  return clips;
}

export function clipsFromGLTF(animations) {
  const clips = {};
  (animations || []).forEach((c, i) => {
    let nm = c.name || ('Clip_' + i);
    if (clips[nm]) nm = nm + '_' + i;
    clips[nm] = c;
  });
  return clips;
}

function requiredBones(clips) {
  const set = new Set();
  for (const clip of Object.values(clips)) {
    for (const t of clip.tracks) {
      const i = t.name.lastIndexOf('.');
      set.add(i > 0 ? t.name.slice(0, i) : t.name);
    }
  }
  return set;
}

export function listBoneNames(root) {
  const s = new Set();
  root.traverse((o) => { if (o.isBone) s.add(o.name); });
  return s;
}

/** Auto-detect which animation set fits this GLB skeleton.
 *  ORDER: UAL1 (65 joints) -> modular women (51) -> modular men (49) -> own animations. */
export function detectRig(root, sets, ownAnimations) {
  const bones = listBoneNames(root);
  const JOINT_TOTAL = { ual: 65, women: 51, men: 49 };
  for (const mode of ['ual', 'women', 'men']) {
    const clips = sets[mode];
    if (!clips) continue;
    const req = requiredBones(clips);
    let ok = req.size > 0;
    for (const b of req) { if (!bones.has(b)) { ok = false; break; } }
    if (ok) {
      const label = mode === 'ual' ? `UAL1 直连（${JOINT_TOTAL.ual} 关节骨架）`
        : mode === 'women' ? `模块化女性骨架（${JOINT_TOTAL.women} 关节）· 重定向动作`
        : `模块化男性骨架（${JOINT_TOTAL.men} 关节）· 重定向动作`;
      return { mode, clips, source: label, jointCount: JOINT_TOTAL[mode], matched: req.size };
    }
  }
  if (ownAnimations && ownAnimations.length) {
    return { mode: 'own', clips: clipsFromGLTF(ownAnimations), source: '使用 GLB 自带动作', jointCount: bones.size, matched: 0 };
  }
  return { mode: 'none', clips: { Static_Pose: makeStaticClip() }, source: '未识别骨架 / 无动作（仅静态 1 帧）', jointCount: bones.size, matched: 0 };
}

/** Synthetic single-pose clip for unknown rigs. */
export function makeStaticClip() {
  const c = new THREE.AnimationClip('Static_Pose', 0.1, []);
  c.userData = { static: true };
  return c;
}

/** Bind-pose bounding box from geometry bounds x node matrices (never skinning!). */
export function measureStaticBox(root) {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3(), tmp = new THREE.Box3();
  root.traverse((o) => {
    if (o.isMesh || o.isSkinnedMesh) {
      const g = o.geometry;
      if (!g.boundingBox) g.computeBoundingBox();
      if (!g.boundingBox) return;
      tmp.copy(g.boundingBox).applyMatrix4(o.matrixWorld);
      if (isFinite(tmp.min.x) && isFinite(tmp.max.x) && isFinite(tmp.max.y)) box.union(tmp);
    }
  });
  return box;
}

/** Clone a source glTF scene into an animatable instance with output materials.
 *  shading: 'soft' = Lambert + camera-side key lights (no shadows, ignores GLB lights)
 *           'flat' = MeshBasicMaterial (pure albedo / texture, unlit) */
/** Quaternius modular female rigs bind most glute/seat vertices to UpperLeg.L/R and
 *  parent the thighs to Root (not Hips). When the pelvis moves or the thighs flex,
 *  the butt rotates with the thighs and turns flat. Blend a smooth band of leg
 *  weights around the hip/seat area over to Hips so the seat follows the pelvis.
 *  Only runs for rigs where UpperLegL/R are parented to Root; idempotent per geometry. */
export function fixFemaleSeatWeights(root) {
  const upL = root.getObjectByName('UpperLegL'), upR = root.getObjectByName('UpperLegR'), hips = root.getObjectByName('Hips');
  if (!upL || !upR || !hips) return 0;
  if (!(upL.parent && upL.parent.name === 'Root' && upR.parent && upR.parent.name === 'Root')) return 0;
  root.updateMatrixWorld(true);
  const thighY = (upL.getWorldPosition(new THREE.Vector3()).y + upR.getWorldPosition(new THREE.Vector3()).y) * 0.5;
  const yStart = thighY - 0.20, yFull = thighY - 0.09;   // native armature units (~metres, thigh root ~1.04)
  const alphaMax = 1.0;
  const V = new THREE.Vector3();
  let touched = 0;
  root.traverse((o) => {
    if (!o.isSkinnedMesh) return;
    const g = o.geometry;
    if (!g || g.userData.__seatFixed) return;
    const pos = g.attributes.position, si = g.attributes.skinIndex, sw = g.attributes.skinWeight;
    if (!pos || !si || !sw || !o.skeleton) return;
    const boneNames = o.skeleton.bones.map((b) => b.name);
    const hipsSlot = boneNames.indexOf('Hips');
    if (hipsSlot < 0) return;
    const bind = o.matrixWorld; // rest world transform of the mesh node (bindMatrix is identity for glTF skins)
    for (let i = 0; i < pos.count; i++) {
      V.fromBufferAttribute(pos, i).applyMatrix4(bind);
      const y = V.y, z = V.z;
      if (y <= yStart) continue;
      const idxs = [si.getX(i), si.getY(i), si.getZ(i), si.getW(i)];
      const ws = [sw.getX(i), sw.getY(i), sw.getZ(i), sw.getW(i)];
      let legW = 0;
      for (let k = 0; k < 4; k++) { const bn = boneNames[idxs[k]] || ''; if (bn === 'UpperLegL' || bn === 'UpperLegR') legW += ws[k]; }
      if (legW < 0.15) continue;
      // glutes are on the BACK of the hip: gate by z so quads (front) stay with the thighs
      let bz = Math.min(1, Math.max(0, (0.03 - z) / 0.07)); bz = bz * bz * (3 - 2 * bz);
      let t = Math.min(1, (y - yStart) / (yFull - yStart)); t = t * t * (3 - 2 * t);
      const alpha = alphaMax * t * bz;
      if (alpha <= 0.001) continue;
      let moved = 0;
      for (let k = 0; k < 4; k++) {
        const bn = boneNames[idxs[k]] || '';
        if (bn === 'UpperLegL' || bn === 'UpperLegR') { const m = ws[k] * alpha; ws[k] -= m; moved += m; }
      }
      if (moved <= 0) continue;
      let hk = -1;
      for (let k = 0; k < 4; k++) if (idxs[k] === hipsSlot) { hk = k; break; }
      if (hk < 0) {
        let mk = 0; for (let k = 1; k < 4; k++) if (ws[k] < ws[mk]) mk = k;
        idxs[mk] = hipsSlot; ws[mk] = 0; hk = mk;
      }
      ws[hk] += moved;
      const sum = ws[0] + ws[1] + ws[2] + ws[3];
      if (sum > 1e-6) for (let k = 0; k < 4; k++) ws[k] /= sum;
      si.setXYZW(i, idxs[0], idxs[1], idxs[2], idxs[3]);
      sw.setXYZW(i, ws[0], ws[1], ws[2], ws[3]);
      touched++;
    }
    if (touched > 0) { si.needsUpdate = true; sw.needsUpdate = true; }
    g.userData.__seatFixed = true;
  });
  return touched;
}

export function buildInstance(srcScene, { shading = 'soft', scale = 1 } = {}) {
  const box = measureStaticBox(srcScene);
  const cloned = cloneSkinned(srcScene);
  sanitizeBoneNames(cloned);
  fixFemaleSeatWeights(cloned);
  cloned.traverse((o) => {
    if (!o.isSkinnedMesh && !o.isMesh) return;
    o.frustumCulled = false;
    const conv = (m) => {
      const opts = {
        color: m.color ? m.color.clone() : new THREE.Color(0xffffff),
        map: m.map || null,
        vertexColors: !!m.vertexColors,
        side: THREE.FrontSide,
      };
      return shading === 'flat' ? new THREE.MeshBasicMaterial(opts) : new THREE.MeshLambertMaterial(opts);
    };
    if (Array.isArray(o.material)) o.material = o.material.map(conv);
    else if (o.material) o.material = conv(o.material);
  });
  const cx = (box.min.x + box.max.x) * 0.5, cz = (box.min.z + box.max.z) * 0.5;
  cloned.scale.setScalar(scale);
  cloned.position.set(-cx * scale, -box.min.y * scale, -cz * scale);
  const holder = new THREE.Group();
  holder.add(cloned);
  const mixer = new THREE.AnimationMixer(cloned);
  return { holder, cloned, mixer, nativeBox: box, nativeHeight: box.max.y - box.min.y };
}
