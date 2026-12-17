import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DIRECTIONS, buildRetargetClips, clipsFromGLTF, detectRig, measureStaticBox, buildInstance } from './rig.js';
import { SpriteRenderer, planFrames, isLoopClip } from './renderer.js';
import { makeZip } from './zip.js';

const $ = (id) => document.getElementById(id);
const tick = () => new Promise((r) => setTimeout(r, 0));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
function safeName(s) { return String(s).replace(/[^\w.-]+/g, '_'); }
function fmtBytes(n) { return n > 1048576 ? (n / 1048576).toFixed(2) + ' MB' : (n / 1024).toFixed(0) + ' KB'; }

function showError(msg) {
  const e = $('err'); e.style.display = 'flex'; e.textContent = '出错了：\n' + msg; console.error(msg);
}
window.addEventListener('error', (ev) => { if (ev && ev.message) showError(ev.message + '\n' + (ev.filename || '') + ':' + (ev.lineno || '')); });
window.addEventListener('unhandledrejection', (ev) => showError(String(ev.reason && ev.reason.stack ? ev.reason.stack : ev.reason)));

const state = {
  ready: false, busy: false, lib: null, sets: {}, loader: new GLTFLoader(),
  gltfCache: new Map(), cur: null, selected: new Set(), results: [],
  renderer: null, preview: { result: null, dir: 0, frame: 0, playing: false, acc: 0, lastT: 0, raf: 0 },
  cfg: { fps: 12, cell: 128, ss: 2, shading: 'soft', scaleMode: 'auto', targetH: 1.8, view: '45' },
};

function loadGLTF(url) {
  return new Promise((res, rej) => state.loader.load(url, res, undefined, (e) => rej(new Error('加载失败 ' + url + ' : ' + (e && e.message ? e.message : e)))));
}
async function loadJSON(url) {
  const r = await fetch(url); if (!r.ok) throw new Error('加载失败 ' + url + ' HTTP ' + r.status); return r.json();
}
let toastTimer = 0;
function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 2200); }
function setStatus(msg) { $('statusText').textContent = msg; }
function setProgress(f) { $('progFill').style.width = (clamp(f, 0, 1) * 100).toFixed(1) + '%'; }

function readCfg() {
  const cfg = state.cfg;
  cfg.fps = clamp(Math.round(+$('fps').value || 12), 1, 30);
  cfg.cell = +$('cellSize').value || 128;
  cfg.ss = +$('ssFactor').value || 2;
  cfg.shading = $('shading').value === 'flat' ? 'flat' : 'soft';
  if ($('cameraView')) { const vv = $('cameraView').value; cfg.view = (vv === '30' || vv === '0' || vv === 'game') ? vv : '45'; }
  cfg.scaleMode = $('scaleMode').value;
  const th = +$('targetH').value; cfg.targetH = (isFinite(th) && th > 0.1) ? clamp(th, 0.3, 6) : 1.8;
  return cfg;
}
function applyCfgToInputs() {
  const c = state.cfg;
  $('fps').value = c.fps; $('cellSize').value = String(c.cell); $('ssFactor').value = String(c.ss);
  $('shading').value = c.shading; $('scaleMode').value = c.scaleMode; $('targetH').value = c.targetH;
  if ($('cameraView')) $('cameraView').value = String(c.view);
}
function computeScale(nativeH, cfg = state.cfg) {
  const h = nativeH > 0.01 ? nativeH : 1.8;
  let factor = 1;
  if (cfg.scaleMode === 'fit') factor = cfg.targetH / h;
  else if (cfg.scaleMode === 'auto') factor = h > cfg.targetH ? cfg.targetH / h : 1;
  return { factor, outH: h * factor };
}

function populateSelect() {
  const sel = $('modelSelect'); sel.innerHTML = '';
  const groups = [
    ['women', '女性角色 · modular_women（10 个）'],
    ['men', '男性角色 · modular_men（11 个）'],
    ['hero', '其他人类 · UAL1 直连（2 个）'],
    ['monster', '怪物 · 自带动作（4 个）'],
  ];
  for (const [g, title] of groups) {
    const og = document.createElement('optgroup'); og.label = title;
    for (const c of state.lib.characters) {
      if (c.group !== g) continue;
      const o = document.createElement('option'); o.value = c.key; o.textContent = `${c.label}  ·  ${c.name}.glb`;
      og.appendChild(o);
    }
    sel.appendChild(og);
  }
  if (!state.lib.characters.length) {
    const o = document.createElement('option');
    o.value = ''; o.textContent = '（示例模型未安装 —— 请拖入自己的 .glb）';
    sel.appendChild(o);
  }
}

function curClips() { return state.cur ? state.cur.detected.clips : {}; }

function setCurrent(cur) {
  const det = detectRig(cur.gltf.scene, state.sets, cur.gltf.animations);
  const box = measureStaticBox(cur.gltf.scene);
  let h = box.max.y - box.min.y;
  if (!isFinite(h) || h < 0.02) h = 1.8;
  cur.detected = det; cur.nativeHeight = h;
  state.cur = cur;
  state.selected = new Set(Object.keys(det.clips));
  clearResults();
  renderClipList();
  refreshMeta();
  $('genBtn').disabled = state.busy || state.selected.size === 0;
}

function renderClipList() {
  const list = $('clipList'); list.innerHTML = '';
  if (!state.cur) return;
  const clips = curClips();
  for (const [name, clip] of Object.entries(clips)) {
    const row = document.createElement('label'); row.className = 'clip';
    const cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = state.selected.has(name); cb.dataset.clip = name;
    const nm = document.createElement('span'); nm.className = 'nm'; nm.textContent = name; nm.title = name;
    const mt = document.createElement('span'); mt.className = 'mt'; mt.textContent = '';
    row.append(cb, nm, mt);
    list.appendChild(row);
  }
  refreshClipMeta();
}

function refreshClipMeta() {
  const clips = curClips();
  const rows = $('clipList').querySelectorAll('.clip');
  rows.forEach((row) => {
    const cb = row.querySelector('input'); const name = cb.dataset.clip; const clip = clips[name]; if (!clip) return;
    cb.checked = state.selected.has(name);
    const n = planFrames(clip, state.cfg.fps).length;
    row.querySelector('.mt').textContent = `${n} 帧 · ${(clip.duration || 0).toFixed(2)}s`;
  });
  const total = Object.keys(clips).length;
  $('clipCount').textContent = `${state.selected.size} / ${total}`;
  $('genBtn').disabled = state.busy || !state.cur || state.selected.size === 0;
}

function refreshMeta() {
  const cur = state.cur; const info = $('modelInfo');
  if (!cur) { info.innerHTML = ''; $('estimate').textContent = ''; return; }
  const cfg = state.cfg; const { factor, outH } = computeScale(cur.nativeHeight, cfg);
  const total = Object.keys(curClips()).length;
  const warn = cur.detected.mode === 'none' ? '<div class="kv"><span>提示</span><span style="color:#ffb347">未识别骨架，只能导出静态 1 帧</span></div>' : '';
  info.innerHTML =
    `<div class="kv"><span>模型</span><span>${cur.label}</span></div>` +
    `<div class="kv"><span>动作来源</span><span>${cur.detected.source}</span></div>` +
    `<div class="kv"><span>骨骼数</span><span>${cur.detected.jointCount}${cur.detected.matched ? `（匹配 ${cur.detected.matched} 根动作骨骼）` : ''}</span></div>` +
    `<div class="kv"><span>原始身高</span><span>${cur.nativeHeight.toFixed(3)} m</span></div>` +
    `<div class="kv"><span>缩放</span><span>× <b>${factor.toFixed(3)}</b> → 输出身高 <b>${outH.toFixed(2)} m</b></span></div>` +
    `<div class="kv"><span>动作</span><span>${total} 个（已选 ${state.selected.size}）</span></div>` + warn;
  refreshClipMeta();
  // estimate
  let frames = 0, maxF = 0;
  for (const [name, clip] of Object.entries(curClips())) {
    if (!state.selected.has(name)) continue;
    const n = planFrames(clip, cfg.fps).length; frames += n; maxF = Math.max(maxF, n);
  }
  const sheets = state.selected.size;
  const maxW = maxF * cfg.cell;
  $('estimate').textContent = `预计：${sheets} 张精灵表 · 共 ${frames} 帧 × 8 方向 = ${frames * 8} 格 · 最宽表 ${maxW}×${8 * cfg.cell} px`;
}

async function loadLibraryModel(key) {
  const def = state.lib && state.lib.characters.find((c) => c.key === key);
  if (!def) return false;
  setStatus(`正在加载模型 ${def.label} …`);
  let gltf = state.gltfCache.get(def.url);
  if (!gltf) { gltf = await loadGLTF(def.url); state.gltfCache.set(def.url, gltf); }
  setCurrent({ key: def.key, name: def.name, fileKey: safeName(def.key), gltf, label: def.label, source: 'library', def });
  $('modelSelect').value = key;
  setStatus(`已加载 ${def.label} · ${state.cur.detected.source} · ${Object.keys(state.cur.detected.clips).length} 个动作`);
  return true;
}

function loadLocalFile(file) {
  return new Promise((resolve) => {
    if (!file || !/\.(glb|gltf)$/i.test(file.name)) { toast('请选择 .glb（推荐）或 .gltf 文件'); resolve(false); return; }
    const base = file.name.replace(/\.(glb|gltf)$/i, '');
    setStatus(`正在读取本地模型 ${file.name} …`);
    const reader = new FileReader();
    reader.onerror = () => { showError('读取文件失败：' + file.name); resolve(false); };
    reader.onload = () => {
      try {
        state.loader.parse(reader.result, '', (gltf) => {
          const key = 'file/' + safeName(base);
          setCurrent({ key, name: base, fileKey: safeName(base), gltf, label: file.name + '（本地文件）', source: 'file' });
          setStatus(`已加载本地模型 ${file.name} · ${state.cur.detected.source} · ${Object.keys(state.cur.detected.clips).length} 个动作`);
          resolve(true);
        }, (err) => { showError('解析模型失败：' + (err && err.message ? err.message : err)); resolve(false); });
      } catch (e) { showError(String(e && e.stack ? e.stack : e)); resolve(false); }
    };
    reader.readAsArrayBuffer(file);
  });
}

function setBusy(b) {
  state.busy = b;
  $('genBtn').disabled = b || !state.cur || state.selected.size === 0;
  $('modelSelect').disabled = b;
  $('fileInput').disabled = b;
  $('clearBtn').disabled = b || state.results.length === 0;
  $('clearBtnTop').disabled = $('clearBtn').disabled;
  $('zipBtn').disabled = b || state.results.length === 0;
  $('zipBtnTop').disabled = $('zipBtn').disabled;
}
function updateResultButtons() {
  const has = state.results.length > 0;
  const dis = state.busy || !has;
  $('zipBtn').disabled = dis; $('zipBtnTop').disabled = dis;
  $('clearBtn').disabled = dis; $('clearBtnTop').disabled = dis;
  $('resultsHead').style.display = has ? 'flex' : 'none';
  $('emptyState').style.display = has ? 'none' : 'block';
  $('resultsCount').textContent = `${state.results.length} 张`;
}

/** True if any sprite cell has opaque pixels on its outer 2px border (content clipped). */
function sheetBorderClipped(sheet, cell, pad = 2) {
  const d = sheet.getContext('2d').getImageData(0, 0, sheet.width, sheet.height).data;
  const W = sheet.width, cols = sheet.width / cell, rows = sheet.height / cell;
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const x0 = c * cell, y0 = r * cell;
    for (let y = 0; y < cell; y++) {
      const row = (y0 + y) * W * 4 + 3;
      for (let x = 0; x < pad; x++) {
        if (d[row + (x0 + x) * 4] > 12) return true;
        if (d[row + (x0 + cell - 1 - x) * 4] > 12) return true;
      }
    }
    for (let x = 0; x < cell; x++) {
      for (let y = 0; y < pad; y++) {
        if (d[(y0 + y) * W * 4 + (x0 + x) * 4 + 3] > 12) return true;
        if (d[(y0 + cell - 1 - y) * W * 4 + (x0 + x) * 4 + 3] > 12) return true;
      }
    }
  }
  return false;
}

async function generate() {
  if (state.busy) return false;
  if (!state.cur) { toast('模型还在加载，请稍候…'); return false; }
  const R = ensureRenderer();
  if (!R) return false;
  readCfg();
  const cur = state.cur, cfg = { ...state.cfg };
  const clips = Object.entries(curClips()).filter(([n]) => state.selected.has(n));
  if (!clips.length) { toast('请至少勾选一个动作'); return false; }
  const { factor } = computeScale(cur.nativeHeight, cfg);
  setBusy(true); clearResults(); setProgress(0);
  const instance = buildInstance(cur.gltf.scene, { shading: cfg.shading, scale: factor });
  R.setView(cfg.view);
  R.prepare(instance);
  R.resize(cfg.cell, cfg.ss);
  const totalCells = clips.reduce((a, [, c]) => a + planFrames(c, cfg.fps).length, 0) * DIRECTIONS.length;
  let done = 0, ok = true;
  try {
    for (let i = 0; i < clips.length; i++) {
      const [name, clip] = clips[i];
      const nFrames = planFrames(clip, cfg.fps).length;
      setStatus(`(${i + 1}/${clips.length}) ${name} · 渲染中…`);
      let r = null, fit = 1;
      for (let attempt = 0; attempt < 6; attempt++) {
        R.setView(cfg.view, fit);
        r = await R.renderSheet({
          instance, clip, fps: cfg.fps, cell: cfg.cell, ss: cfg.ss,
          onProgress: (d, f, c) => {
            const p = Math.min(0.999, (done + c) / totalCells);
            setProgress(p);
            setStatus(`(${i + 1}/${clips.length}) ${name} · 方向 ${d + 1}/8 · 帧 ${f + 1}/${nFrames}${fit > 1 ? ` · 自动拉远取景 ×${fit.toFixed(2)}` : ''} · ${(p * 100).toFixed(0)}%`);
          },
        });
        if (!sheetBorderClipped(r.sheet, cfg.cell)) break;
        fit *= 1.15;
      }
      const vi = R.viewInfo(cfg.cell);
      const blob = await new Promise((res) => r.sheet.toBlob(res, 'image/png'));
      const file = `${cur.fileKey}__${safeName(name)}__${cfg.cell}px_8dir_${cfg.fps}fps.png`;
      const result = {
        clipName: name, file, blob, size: blob.size, sheet: r.sheet, frames: r.frames, dirs: r.dirs, cell: r.cell,
        duration: clip.duration || 0, loop: isLoopClip(name), fps: cfg.fps, modelKey: cur.key, lift: r.lift || 0,
        fitScale: fit, spanM: vi.spanM, groundY: vi.anchorPx.groundY,
      };
      state.results.push(result);
      addResultCard(result);
      done += r.frames * DIRECTIONS.length;
      setProgress(done / totalCells);
      updateResultButtons();
      await tick();
    }
  } catch (e) {
    ok = false; showError(String(e && e.stack ? e.stack : e));
  } finally {
    R.setView(cfg.view, 1);
    R.release();
    setBusy(false); updateResultButtons();
  }
  if (ok) {
    setStatus(`完成：${state.results.length} 张精灵表 · ${cfg.cell}×${cfg.cell} px · 8 方向 · ${cfg.fps} FPS · 可预览或下载 ZIP`);
    toast('精灵图生成完成');
  }
  return ok;
}

function addResultCard(res) {
  const grid = $('resultsGrid');
  const card = document.createElement('div'); card.className = 'resCard';
  const thumb = document.createElement('div'); thumb.className = 'resThumb';
  const cvs = document.createElement('canvas'); cvs.width = res.sheet.width; cvs.height = res.sheet.height;
  cvs.getContext('2d').drawImage(res.sheet, 0, 0);
  thumb.appendChild(cvs);
  const body = document.createElement('div'); body.className = 'resBody';
  const title = document.createElement('div'); title.className = 'title'; title.textContent = res.clipName; title.title = res.clipName;
  const meta = document.createElement('div'); meta.className = 'meta';
  meta.innerHTML = `${res.frames} 帧 × 8 方向 · ${res.sheet.width}×${res.sheet.height} px<br>${res.duration.toFixed(2)}s · ${res.fps} FPS · ${fmtBytes(res.size)}${res.loop ? ' · 循环' : ''}${res.lift > 0.01 ? ' · 抬升 ' + res.lift.toFixed(2) + 'm' : ''}${res.fitScale > 1.01 ? ' · 自动拉远 ×' + res.fitScale.toFixed(2) : ''}`;
  const btns = document.createElement('div'); btns.className = 'btns';
  const bPrev = document.createElement('button'); bPrev.className = 'mini-btn'; bPrev.textContent = '预览';
  const bDl = document.createElement('button'); bDl.className = 'mini-btn'; bDl.textContent = '下载 PNG';
  bPrev.onclick = (e) => { e.stopPropagation(); openPreview(res); };
  bDl.onclick = (e) => { e.stopPropagation(); downloadBlob(res.blob, res.file); };
  btns.append(bPrev, bDl);
  body.append(title, meta, btns);
  card.append(thumb, body);
  thumb.onclick = () => openPreview(res);
  res.cardEl = card;
  grid.appendChild(card);
}

function populateDirs() {
  const sel = $('pvDir'); sel.innerHTML = '';
  DIRECTIONS.forEach((d, i) => {
    const o = document.createElement('option'); o.value = String(i); o.textContent = `${i} · ${d.label}（相对镜头 yaw ${d.yaw}°）`;
    sel.appendChild(o);
  });
}

function openPreview(res) {
  for (const r of state.results) if (r.cardEl) r.cardEl.classList.toggle('active', r === res);
  const p = state.preview;
  p.result = res; p.dir = 0; p.frame = 0; p.acc = 0; p.playing = res.frames > 1; p.lastT = performance.now();
  $('previewBar').style.display = 'flex';
  $('pvTitle').textContent = `${res.clipName} · ${res.modelKey}`;
  $('pvDir').value = '0';
  $('pvFrame').max = String(res.frames - 1); $('pvFrame').value = '0';
  $('pvPlay').textContent = p.playing ? '暂停' : '播放';
  drawPv();
  if (!p.raf) p.raf = requestAnimationFrame(pvLoop);
}

function drawPv() {
  const p = state.preview, r = p.result; if (!r) return;
  const cvs = $('pvCanvas'), c = cvs.getContext('2d');
  c.imageSmoothingEnabled = false;
  c.clearRect(0, 0, cvs.width, cvs.height);
  const cell = r.cell, size = Math.min(cvs.width, cvs.height), scale = Math.min(size / cell, 2.4), w = Math.round(cell * scale);
  const ox = Math.round((cvs.width - w) / 2), oy = Math.round((cvs.height - w) / 2);
  c.drawImage(r.sheet, p.frame * cell, p.dir * cell, cell, cell, ox, oy, w, w);
  $('pvFrame').max = String(r.frames - 1);
  if (document.activeElement !== $('pvFrame')) $('pvFrame').value = String(p.frame);
  $('pvLabel').textContent = `帧 ${p.frame + 1}/${r.frames} · ${DIRECTIONS[p.dir].label}`;
}

function pvLoop(ts) {
  const p = state.preview;
  if (!p.result) { p.raf = 0; return; }
  if (p.playing) {
    const dt = Math.min(0.1, Math.max(0, (ts - p.lastT) / 1000));
    p.lastT = ts;
    p.acc += dt * p.result.fps;
    if (p.acc >= 1) { const adv = Math.floor(p.acc); p.acc -= adv; p.frame = (p.frame + adv) % p.result.frames; }
  } else p.lastT = ts;
  drawPv();
  p.raf = requestAnimationFrame(pvLoop);
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = filename; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 1500);
}

function makeManifest(cur, cfg) {
  const { factor, outH } = computeScale(cur.nativeHeight, cfg);
  const cell = cfg.cell;
  const vi = ensureRenderer().viewInfo(cell);
  return {
    generator: 'glb2sprite',
    created: new Date().toISOString(),
    model: {
      key: cur.key, name: cur.name, source: cur.source, rigMode: cur.detected.mode, rigSource: cur.detected.source,
      jointCount: cur.detected.jointCount, nativeHeightM: +cur.nativeHeight.toFixed(4), scale: +factor.toFixed(5), outputHeightM: +outH.toFixed(4),
    },
    options: {
      cellPx: cell, fps: cfg.fps, supersample: cfg.ss, shading: cfg.shading, background: 'transparent',
      camera: {
        projection: vi.projection, yawDeg: vi.yawDeg, pitchDeg: vi.pitchDeg, spanM: vi.spanM,
        verticalBottom: vi.verticalBottom, verticalTop: vi.verticalTop, label: vi.label,
      },
      sheetLayout: 'rows = 8 directions relative to the camera (row 0 faces the camera horizontally, +45deg per row), columns = frames (left to right)',
      directions: vi.directions,
      anchorPx: { centerX: vi.anchorPx.centerX, groundY: vi.anchorPx.groundY },
    },
    sheets: state.results.map((r) => ({
      clip: r.clipName, file: r.file, frames: r.frames, rows: r.dirs, widthPx: r.sheet.width, heightPx: r.sheet.height,
      cellPx: r.cell, durationSec: +r.duration.toFixed(4), loop: r.loop, fps: r.fps, bytes: r.size, liftM: +(r.lift || 0).toFixed(3),
      fitScale: +(r.fitScale || 1).toFixed(4), cameraSpanM: +(r.spanM || 0).toFixed(3), groundYpx: r.groundY,
    })),
  };
}

const ZIP_README = [
  'glb2sprite — 精灵表输出说明',
  '',
  '每张 PNG = 一个动作的精灵表：',
  '  - 相机：正交斜上方俯视（默认仰角 45°、水平方位 45°），与像素版固定斜 45° 视角一致；具体参数见 manifest.json 的 options.camera',
  '  - 行（8 行）：8 个方向（相对镜头），行 0 = 正面朝向镜头，每往下一行 +45°（右前/右侧/右后/背面/左后/左侧/左前）；各行对应的世界朝向 yaw 见 manifest.json options.directions[].worldYawDeg',
  '  - 列（N 列）：动作帧，从左到右按采样时间排列；循环动作不包含重复的末帧，非循环动作包含结束帧',
  '  - 每格为 cell x cell 像素，透明背景；角色脚底中心位于每格 (cell/2, groundY) 附近',
  '  - 已经忽略场景光源与阴影（柔光或无光照），超过目标身高的模型已等比缩放到标准身高',
  '  - 详细参数（缩放、方向表、每张表帧数）见 manifest.json',
  '',
].join('\n');

async function buildZipBlob(cur, cfg) {
  const files = [];
  for (const r of state.results) files.push({ name: r.file, data: new Uint8Array(await r.blob.arrayBuffer()) });
  const enc = new TextEncoder();
  files.push({ name: 'manifest.json', data: enc.encode(JSON.stringify(makeManifest(cur, cfg), null, 2)) });
  files.push({ name: 'README.txt', data: enc.encode(ZIP_README) });
  return new Blob([makeZip(files)], { type: 'application/zip' });
}

async function downloadZip() {
  if (!state.results.length || !state.cur || state.busy) return;
  const cur = state.cur, cfg = { ...state.cfg };
  setStatus('正在打包 ZIP …'); toast('正在打包 ZIP…');
  try {
    const blob = await buildZipBlob(cur, cfg);
    downloadBlob(blob, `${cur.fileKey}_sprites_${cfg.cell}px_8dir_${cfg.fps}fps.zip`);
    setStatus(`ZIP 已生成：${fmtBytes(blob.size)}（${state.results.length} 张精灵表 + manifest.json）`);
  } catch (e) { showError('打包失败：' + (e && e.stack ? e.stack : e)); }
}

function clearResults() {
  const p = state.preview;
  if (p.raf) { cancelAnimationFrame(p.raf); p.raf = 0; }
  p.result = null;
  $('previewBar').style.display = 'none';
  state.results = [];
  $('resultsGrid').innerHTML = '';
  updateResultButtons();
}

function bindEvents() {
  $('modelSelect').addEventListener('change', async (e) => {
    if (state.busy) return;
    try { await loadLibraryModel(e.target.value); } catch (err) { showError(String(err && err.stack ? err.stack : err)); }
  });
  $('fileInput').addEventListener('change', async (e) => {
    const f = e.target.files && e.target.files[0]; e.target.value = '';
    if (f && !state.busy) await loadLocalFile(f);
  });
  $('clipList').addEventListener('change', (e) => {
    const cb = e.target.closest ? e.target.closest('input[data-clip]') : null; if (!cb) return;
    if (cb.checked) state.selected.add(cb.dataset.clip); else state.selected.delete(cb.dataset.clip);
    refreshMeta();
  });
  $('selAll').onclick = () => { if (state.busy) return; state.selected = new Set(Object.keys(curClips())); renderClipList(); refreshMeta(); };
  $('selNone').onclick = () => { if (state.busy) return; state.selected.clear(); renderClipList(); refreshMeta(); };
  const onCfg = () => { readCfg(); refreshMeta(); };
  for (const id of ['fps', 'cellSize', 'ssFactor', 'shading', 'scaleMode', 'targetH', 'cameraView']) {
    $(id).addEventListener('input', onCfg); $(id).addEventListener('change', onCfg);
  }
  $('genBtn').onclick = () => { generate(); };
  $('zipBtn').onclick = () => { downloadZip(); };
  $('zipBtnTop').onclick = () => { downloadZip(); };
  $('clearBtn').onclick = () => { if (!state.busy) clearResults(); };
  $('clearBtnTop').onclick = () => { if (!state.busy) clearResults(); };
  $('pvDir').addEventListener('change', (e) => { state.preview.dir = +e.target.value || 0; drawPv(); });
  $('pvPlay').addEventListener('click', () => {
    const p = state.preview; if (!p.result || p.result.frames <= 1) return;
    p.playing = !p.playing; p.lastT = performance.now(); $('pvPlay').textContent = p.playing ? '暂停' : '播放';
  });
  $('pvFrame').addEventListener('input', (e) => {
    const p = state.preview; if (!p.result) return;
    p.playing = false; $('pvPlay').textContent = '播放';
    p.frame = clamp(+e.target.value || 0, 0, p.result.frames - 1); drawPv();
  });
  let dragDepth = 0;
  window.addEventListener('dragenter', (e) => {
    if (e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files')) { dragDepth++; $('dropOverlay').style.display = 'flex'; }
  });
  window.addEventListener('dragover', (e) => { e.preventDefault(); });
  window.addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (dragDepth === 0) $('dropOverlay').style.display = 'none'; });
  window.addEventListener('drop', async (e) => {
    e.preventDefault(); dragDepth = 0; $('dropOverlay').style.display = 'none';
    const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (f && !state.busy) await loadLocalFile(f);
  });
}

window.__forge = {
  get ready() { return state.ready; },
  state,
  selectModel: (key) => loadLibraryModel(key),
  loadFile: (file) => loadLocalFile(file),
  setClips: (names) => {
    const all = Object.keys(curClips());
    state.selected = new Set(names.filter((n) => all.includes(n)));
    renderClipList(); refreshMeta();
    return state.selected.size;
  },
  setCfg: (partial) => {
    Object.assign(state.cfg, partial || {});
    applyCfgToInputs(); readCfg(); refreshMeta();
    return { ...state.cfg };
  },
  generate: () => generate(),
  buildZipBlob: () => buildZipBlob(state.cur, { ...state.cfg }),
  clearResults,
  openPreview: (name) => { const r = state.results.find((x) => x.clipName === name); if (r) openPreview(r); return !!r; },
  summary: () => {
    const c = state.cur;
    if (!c) return null;
    const s = computeScale(c.nativeHeight);
    return {
      model: c.key, name: c.name, rigMode: c.detected.mode, rigSource: c.detected.source, jointCount: c.detected.jointCount,
      nativeHeight: +c.nativeHeight.toFixed(4), scale: +s.factor.toFixed(4), outHeight: +s.outH.toFixed(4),
      clipsTotal: Object.keys(curClips()).length, clipsSelected: state.selected.size,
      results: state.results.map((r) => ({ clip: r.clipName, frames: r.frames, cell: r.cell, w: r.sheet.width, h: r.sheet.height, bytes: r.size, file: r.file })),
    };
  },
};

function ensureRenderer() {
  if (state.renderer) return state.renderer;
  try {
    state.renderer = new SpriteRenderer();
  } catch (e) {
    state.renderer = null;
    showError('WebGL 初始化失败：' + (e && e.message ? e.message : e) + '\n请关掉其他占用显卡的网页后刷新页面重试。');
    return null;
  }
  return state.renderer;
}

async function boot() {
  bindEvents();
  populateDirs();
  // create the GL context up-front so an early click on 生成 never hits a null renderer
  ensureRenderer();
  const lib = await loadJSON('./models/library.json');
  state.sets = {};
  // Animation library paths come from library.json (bundled demo/ or a locally installed
  // models/ tree); each one falls back to the other location so either layout works.
  const first = (urls, fn) => (async () => {
    let lastErr;
    for (const u of urls.filter(Boolean)) { try { return await fn(u); } catch (e) { lastErr = e; } }
    throw lastErr || new Error('no candidate url');
  })();
  const rt = lib.retarget || {};
  const missing = [];
  try { const ual = await first([lib.ual, 'models/animations/UAL1.glb'], loadGLTF); state.sets.ual = clipsFromGLTF(ual.animations); }
  catch { missing.push('UAL1.glb'); }
  try { state.sets.women = buildRetargetClips(await first([rt.women, 'models/animations/retarget_women.json'], loadJSON)); }
  catch { missing.push('retarget_women.json'); }
  try { state.sets.men = buildRetargetClips(await first([rt.men, 'models/animations/retarget_men.json'], loadJSON)); }
  catch { missing.push('retarget_men.json'); }
  ensureRenderer();
  // Keep only demo characters whose GLB is actually present on disk.
  const avail = await Promise.all(lib.characters.map((c) => fetch(c.url, { method: 'HEAD' }).then((r) => r.ok).catch(() => false)));
  state.lib = { ...lib, characters: lib.characters.filter((_, i) => avail[i]) };
  const counts = Object.fromEntries(Object.entries(state.sets).map(([k, v]) => [k, Object.keys(v).length]));
  populateSelect();
  if (!state.lib.characters.length) {
    $('libBadge').textContent = '示例模型未安装 · 直接用你自己的 .glb';
    setStatus('未找到内置示例模型：把任意 .glb 拖进页面或点「选择本地 GLB 文件」即可使用。');
    $('readyBadge').style.display = 'inline-block';
    state.ready = true;
    return;
  }
  $('libBadge').textContent = `动作库：UAL1 ${counts.ual || 0} 段 · 女 ${counts.women || 0} · 男 ${counts.men || 0} · 角色 ${state.lib.characters.length} 个`;
  setStatus(missing.length ? `部分动作库缺失（${missing.join(' / ')}），正在加载默认模型…` : '动作库已就绪，正在加载默认模型…');
  const defKey = state.lib.characters.some((c) => c.key === 'women/Casual') ? 'women/Casual' : state.lib.characters[0].key;
  await loadLibraryModel(defKey);
  setProgress(0);
  state.ready = true;
  $('readyBadge').style.display = 'inline-block';
}

boot().catch((e) => showError(e && e.stack ? e.stack : String(e)));
