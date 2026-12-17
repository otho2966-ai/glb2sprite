import * as THREE from 'three';
import { DIRECTIONS } from './rig.js';

// Camera presets shared by every sprite (metres). Cell is square.
// Default: oblique top-down 45° (azimuth 45° + elevation 45°, orthographic) — matches the fixed
// diagonal camera of the pixel game. `vBottom`/`span` describe the visible window along the
// camera "screen-up" axis: v = dot(worldPoint, cameraUp).
export const VIEWS = {
  45: { pitchDeg: 45, yawDeg: 45, span: 3.85, vBottom: -1.70, label: '斜上方 45°（斜 45° 视角，默认）' },
  30: { pitchDeg: 30, yawDeg: 45, span: 3.85, vBottom: -1.60, label: '斜上方 30°' },
  0: { pitchDeg: 0, yawDeg: 0, span: 2.35, vBottom: -0.175, label: '平视 0°' },
  // Iso 游戏相机：yaw -45°（相机位于世界 -x/+y 方向）、俯仰 atan(0.52)≈27.47°，
  // 并把垂直轴拉伸 1/cos(pitch)=sqrt(1+0.52²) 以匹配 z+0.52*depth 的等距投影（常见于 2.5D 游戏）。
  game: {
    pitchDeg: Math.atan(0.52) * 180 / Math.PI, yawDeg: -45, span: 3.85, vBottom: -1.30,
    vStretch: Math.sqrt(1 + 0.52 * 0.52), label: '斜 45° 游戏相机（带垂直拉伸 vStretch）',
  },
};
// backwards-compatible export (flat preset)
export const VIEW = { span: VIEWS[0].span, centerY: VIEWS[0].vBottom + VIEWS[0].span / 2 };

export function isLoopClip(name) { return /Loop/i.test(name) || name === 'A_TPose'; }

/** Sample times for a clip. Looping clips exclude the duplicate end frame; one-shots include it. */
export function planFrames(clip, fps) {
  if (clip.userData && clip.userData.static) return [0];
  if (clip.name === 'A_TPose') return [0];
  const dur = Math.max(0.001, clip.duration || 0.033);
  if (isLoopClip(clip.name)) {
    const n = Math.max(2, Math.round(dur * fps));
    return Array.from({ length: n }, (_, i) => (i / n) * dur);
  }
  const n = Math.max(2, Math.round(dur * fps) + 1);
  return Array.from({ length: n }, (_, i) => (dur * i) / (n - 1));
}

export class SpriteRenderer {
  constructor() {
    this.renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(1);
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.scene = new THREE.Scene();

    const v0 = VIEWS[45];
    const half = v0.span / 2;
    this.camera = new THREE.OrthographicCamera(-half, half, half, -half, 0.1, 80);
    this.scene.add(this.camera);

    // fixed studio lights relative to the camera: no shadows, no scene light dependency
    this.hemi = new THREE.HemisphereLight(0xffffff, 0x9aa3b0, 1.3);
    this.key = new THREE.DirectionalLight(0xffffff, 1.55);
    this.fill = new THREE.DirectionalLight(0xdfe8ff, 0.55);
    this.scene.add(this.hemi, this.key, this.fill);

    this.cell = 128; this.ss = 2; this.glSize = 256;
    this.instance = null;
    this.setView(45);
  }

  /** Oblique camera: azimuth `yawDeg` around Y from the target toward the camera, elevation
   *  `pitchDeg` above the horizon. Screen rows keep facing the camera at row 0. */
  setView(key, spanScale = 1) {
    const base = VIEWS[String(key)] || VIEWS[45];
    const scale = Math.max(1, spanScale || 1);
    const span = base.span * scale;
    const vc = base.vBottom + base.span / 2;
    const v = { ...base, span, vBottom: vc - span / 2, baseKey: String(base.pitchDeg), spanScale: scale };
    this.view = v;
    const el = THREE.MathUtils.degToRad(v.pitchDeg), az = THREE.MathUtils.degToRad(v.yawDeg);
    const h = new THREE.Vector3(Math.sin(az), 0, Math.cos(az)); // horizontal target -> camera
    const yw = new THREE.Vector3(0, 1, 0);
    const u = yw.clone().multiplyScalar(Math.cos(el)).addScaledVector(h, -Math.sin(el)); // camera up
    const d = h.clone().multiplyScalar(Math.cos(el)).addScaledVector(yw, Math.sin(el));  // target -> camera
    const right = new THREE.Vector3().crossVectors(yw, h).normalize();
    // vertical stretch: displayed vertical coordinate = true_ortho_v * vStretch
    // (for the game preset this cancels cos(pitch) so 1 m of height = 1 m of horizontal px
    //  and depth shifts by tan(pitch)=0.52 exactly like Cam::project).
    const stretch = v.vStretch || 1;
    const vCenterTrue = (v.vBottom + v.span / 2) / stretch;
    const C = u.clone().multiplyScalar(vCenterTrue);
    const halfW = v.span / 2, halfH = (v.span / stretch) / 2;
    const cam = this.camera;
    cam.left = -halfW; cam.right = halfW; cam.top = halfH; cam.bottom = -halfH;
    cam.up.copy(u);
    cam.position.copy(C).addScaledVector(d, 24);
    cam.lookAt(C);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    // lights stay fixed relative to the camera
    this.key.position.copy(right.clone().multiplyScalar(2.2)).addScaledVector(yw, 3.0).addScaledVector(h, 3.5);
    this.fill.position.copy(right.clone().multiplyScalar(-3.2)).addScaledVector(yw, 1.0).addScaledVector(h, 2.6);
    this.hemi.position.copy(u);
    return v;
  }

  /** Camera + direction metadata for manifest / UI. */
  viewInfo(cell) {
    const v = this.view; const vTop = v.vBottom + v.span;
    return {
      key: String(v.pitchDeg), label: v.label, projection: 'orthographic',
      yawDeg: v.yawDeg, pitchDeg: v.pitchDeg, spanM: v.span, verticalBottom: v.vBottom, verticalTop: +vTop.toFixed(3),
      anchorPx: { centerX: cell / 2, groundY: +((vTop / v.span) * cell).toFixed(2) },
      directions: DIRECTIONS.map((dd, i) => ({ index: i, label: dd.label, relativeYawDeg: dd.yaw, worldYawDeg: (v.yawDeg + dd.yaw) % 360 })),
    };
  }

  resize(cell, ss) {
    this.cell = cell; this.ss = ss; this.glSize = cell * ss;
    this.renderer.setSize(this.glSize, this.glSize, false);
  }

  prepare(instance) {
    this.release();
    this.instance = instance;
    this.scene.add(instance.holder);
  }

  release() {
    if (this.instance) {
      this.scene.remove(this.instance.holder);
      this.instance.mixer.stopAllAction();
      this.instance = null;
    }
  }

  /** Render one clip into a (frames columns x 8 direction rows) sprite sheet canvas. */
  async renderSheet({ instance, clip, fps, cell, ss, onProgress }) {
    this.resize(cell, ss);
    const times = planFrames(clip, fps);
    const n = times.length, dirs = DIRECTIONS.length;
    const sheet = document.createElement('canvas');
    sheet.width = n * cell; sheet.height = dirs * cell;
    const ctx = sheet.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    const gl = this.renderer.domElement;

    const mixer = instance.mixer;
    mixer.stopAllAction();
    let action = null;
    const animated = clip.tracks && clip.tracks.length > 0;
    if (animated) {
      action = mixer.clipAction(clip);
      action.reset();
      action.setLoop(THREE.LoopRepeat, Infinity);
      action.clampWhenFinished = false;
      action.enabled = true;
      action.play();
    }
    const maxT = Math.max(0, (clip.duration || 0.1) - 1e-4);

    // Per-clip ground lift: some clips (Swim_Idle_Loop / Swim_Fwd_Loop) are authored around a
    // water surface, so the body sits far below y=0. Lift the whole clip so it stays inside
    // the sprite cell and keeps the ground line as its bottom anchor. Grounded clips are untouched.
    const bones = [];
    instance.cloned.traverse((o) => { if (o.isBone) bones.push(o); });
    let minY = Infinity;
    instance.holder.position.y = 0;
    for (let f = 0; f < n; f++) {
      if (action) mixer.setTime(Math.min(times[f], maxT));
      instance.holder.updateMatrixWorld(true);
      for (const b of bones) { const y = b.matrixWorld.elements[13]; if (y < minY) minY = y; }
    }
    const lift = minY < -0.10 ? (-minY + 0.06) : 0;

    const total = dirs * n;
    let count = 0;
    for (let d = 0; d < dirs; d++) {
      instance.holder.rotation.y = THREE.MathUtils.degToRad(this.view.yawDeg + DIRECTIONS[d].yaw);
      for (let f = 0; f < n; f++) {
        if (action) {
          const t = Math.min(times[f], maxT);
          mixer.setTime(t);
        }
        instance.holder.position.y = lift;
        this.renderer.render(this.scene, this.camera);
        ctx.drawImage(gl, 0, 0, gl.width, gl.height, f * cell, d * cell, cell, cell);
        count++;
        if (onProgress && (count % 6 === 0 || count === total)) onProgress(d, f, count, total);
        if ((count & 7) === 0) await new Promise((r) => setTimeout(r, 0));
      }
    }
    if (action) mixer.stopAllAction();
    instance.holder.rotation.y = 0;
    instance.holder.position.y = 0;
    return { sheet, frames: n, dirs, cell, lift };
  }
}
