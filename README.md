# glb2sprite

**Turn any rigged `.glb` character into 8-direction 2D sprite sheets — in your browser, no build step, no upload.**

[中文说明](README.zh-CN.md) · [License](LICENSE) · [Credits](CREDITS.md)

![glb2sprite UI](docs/screenshots/ui_results.png)

glb2sprite renders a 3D model with an orthographic camera fixed at an oblique 45° top-down angle,
sweeps it through 8 headings, samples every frame of every animation clip, and packs the result into
one transparent PNG per clip: **rows = directions, columns = frames** — exactly what a 2.5D / isometric /
top-down game needs for billboarded characters.

Everything runs locally against a tiny zero-dependency Node static server. Nothing is ever uploaded.

---

## Why

2.5D games (top-down, isometric, tactics, ARPG) want cheap 2D sprites, but modern pipelines only hand
you 3D assets. Doing it by hand — 8 rotations × dozens of clips × dozens of frames — is unusable.
glb2sprite automates the whole thing:

- the camera is chosen once and applied to every clip, so all sheets are pixel-consistent and
  interchangeable;
- it stays rig-agnostic: the skeleton is detected, and the tool either reuses a bundled animation
  library or falls back to whatever clips the GLB already carries;
- it emits a `manifest.json` with frame counts, per-row world yaw, anchor pixel and camera parameters,
  so an engine can consume the sheets without guessing.

## Quick start

**Online demo:** https://otho2966-ai.github.io/glb2sprite/ — no install, just drag your own `.glb` in
(the demo assets aren't hosted, see below).

Locally — requires **Node.js 18+**. No dependencies, no bundler.

```bash
git clone https://github.com/<you>/glb2sprite.git
cd glb2sprite
node server.mjs --open        # → http://127.0.0.1:4175/
```

On Windows you can also just double-click **`start-glb2sprite.bat`**; `npm start` does the same thing.

> Opening `index.html` via `file://` will not work — ES modules and `.glb` need an `http://` origin.
> That is the only reason the tiny server exists.

Then drag a `.glb` onto the page, click **选择本地 GLB 文件…**, or pick one of the demo characters
(see *Demo assets* below).

## What you get

| Setting | Default | Notes |
| --- | --- | --- |
| Camera | oblique 45° (azimuth 45°, pitch 45°, orthographic) | also 30°, flat 0°, and an iso-game preset with vertical stretch |
| Directions | 8, fixed | row 0 = front, +45° per row |
| Cell size | 128 px | 64 / 128 / 256 |
| Supersampling | 2× | render 256 → downscale to 128 for clean edges |
| FPS | 12 | 1–30 |
| Shading | soft (Lambert + 3 lights on the camera side, no shadows) | or unlit (material colour / texture / vertex colour) |
| Background | transparent | alpha PNG |

- **One PNG per clip**, e.g. `women_Casual__Walk_Loop__128px_8dir_12fps.png` → `8 rows × N columns`,
  each cell `cell × cell`, transparent.
- **Loop clips** are sampled over a full cycle without the duplicated last frame; **one-shot clips**
  include the end frame; a T-pose clip is a single frame.
- **Height normalisation**: models taller than the target height (default adult = 1.8 m) are scaled
  down proportionally; shorter models are left as-is (or force-fit, your choice).
- **Auto zoom-out guard**: after rendering, every cell border is checked for clipped pixels; if a clip
  (death animations, big monsters, jumps) overflows, only that clip is re-rendered further back
  (×1.15 steps) and the correction is recorded in the manifest.
- **Water-level clips**: animations authored below the ground plane (swimming) are lifted so the whole
  sheet stays in frame.
- **Download all** → a ZIP with every PNG + `manifest.json` + `README.txt`.

### Sheet layout

```
            frame 0   frame 1   frame 2   ...   (time →)
dir 0  front    ▢        ▢        ▢
dir 1  front-R  ▢        ▢        ▢
dir 2  right    ▢        ▢        ▢
dir 3  back-R   ▢        ▢        ▢
dir 4  back     ▢        ▢        ▢
dir 5  back-L   ▢        ▢        ▢
dir 6  left     ▢        ▢        ▢
dir 7  front-L  ▢        ▢        ▢
```

Rows are relative to the camera (row 0 faces the camera horizontally). The manifest gives both
`relativeYawDeg` and `worldYawDeg` per row, so the whole set can be offset to match your game's heading.

### manifest.json

```json
{
  "generator": "glb2sprite",
  "created": "2026-12-17T08:00:00.000Z",
  "model": { "key": "women/Casual", "rigMode": "women", "jointCount": 51,
             "nativeHeightM": 1.852, "scale": 0.9719, "outputHeightM": 1.8 },
  "options": {
    "cellPx": 128, "fps": 12, "supersample": 2, "shading": "soft", "background": "transparent",
    "camera": { "projection": "orthographic", "yawDeg": 45, "pitchDeg": 45, "spanM": 3.85 },
    "sheetLayout": "rows = 8 directions relative to the camera, columns = frames",
    "directions": [ { "relativeYawDeg": 0, "worldYawDeg": 45 } ],
    "anchorPx": { "centerX": 64, "groundY": 71.5 }
  },
  "sheets": [ { "clip": "Walk_Loop", "file": "women_Casual__Walk_Loop__128px_8dir_12fps.png",
                "frames": 20, "rows": 8, "widthPx": 2560, "heightPx": 1024,
                "durationSec": 1.6667, "loop": true, "fps": 12, "liftM": 0,
                "fitScale": 1, "cameraSpanM": 3.85, "groundYpx": 71.5 } ]
}
```

`anchorPx` is the pixel where the character's feet meet the ground — use it to align sprites in-engine.

![Walk cycle preview](docs/screenshots/preview_women_Casual_Walk_Loop.png)

## Rig detection

No per-model configuration. On load the skeleton is matched against known layouts:

| Mode | Condition | Clips used |
| --- | --- | --- |
| `ual` | the model carries the full Universal Animation Library skeleton (65 bones) | the bundled UAL clip set, applied as-is |
| `women` / `men` | the modular female (51 joints) / male (49 joints) skeleton | bundled retargeted clips (baked offline into JSON) |
| `own` | no match, but the GLB ships its own `animations` | the model's own clips |
| `none` | no match, no animations | a single static T-pose, 8 directions |

Any GLB with its own animations works out of the box; Quaternius-style characters get a full 43-clip
library for free; a brand-new skeleton can be supported by baking a retarget set with
`tools/bake_retarget.py` and registering it in `detectRig()` in `src/rig.js`.

## Demo assets

`demo/` bundles a minimal set so the hosted demo is usable out of the box: the Universal Animation
Library clips (43), the two retargeted clip JSONs, and three characters (female / male / UAL hero).

The full 27-character library is **not** in this repo — those packs are third-party free assets by
[Quaternius](https://quaternius.com), whose license lets them ship inside a product but not be
re-published as an asset pack. Download and install the rest locally whenever you want:

```bash
python tools/setup_assets.py <path-to-exported-glb-tree>
```

Any of it can be missing: the page degrades gracefully and you can always just drag in your own `.glb`.
See [`demo/README.md`](demo/README.md) for the asset notice.

## Project layout

```
index.html               UI: model picker, scaling, clip list, output settings, progress, preview, results
server.mjs               zero-dependency static server (port 4175, --open launches a browser)
start-glb2sprite.bat     Windows launcher
src/main.js              UI logic, generation flow, result cards, preview player, ZIP download, __forge API
src/rig.js               skeleton detection, clip construction, bone-name cleanup, bounds, instance setup
src/renderer.js          SpriteRenderer: camera presets, frame planning, per-direction rendering, sheet packing
src/zip.js               minimal ZIP writer (STORE + UTF-8 names + CRC32)
vendor/                  three.js r169 + GLTFLoader / SkeletonUtils / BufferGeometryUtils
models/library.json      demo character index (metadata only)
tools/bake_retarget.py   offline retarget bake: source clips → target skeleton JSON
tools/verify_retarget.py numeric FK check of the baked clips (non-zero exit on failure)
tools/setup_assets.py    installs local demo assets
tools/*.mjs              Chrome DevTools Protocol helpers: screenshot, reload, dump a sheet, dump a ZIP
```

## Debug API

Available in the console (or over CDP) as `window.__forge`:

```js
__forge.summary()                                   // current model, rig mode, height, results
await __forge.selectModel('women/Casual')
__forge.setCfg({ fps: 6, cell: 128, ss: 2, shading: 'soft' })
__forge.setClips(['Walk_Loop', 'Idle_Loop'])
await __forge.generate()                            // Promise<boolean>
__forge.openPreview('Walk_Loop')
await __forge.buildZipBlob()                        // ZIP as a Blob
```

Headless checks: launch Chrome with its own debugging port and its own `--user-data-dir`
(don't reuse 9222 — a normal Chrome usually owns it), e.g.
`--remote-debugging-port=9335 --user-data-dir=./.tmp-profile`, then run
`CDP_PORT=9335 node tools/dump_all.mjs`.

## Notes & limits

- The 45° framing is sized so every human action (including a death animation lying ~1.8 m off the
  origin) fits in all 8 directions — which leaves an adult about 42 px tall in a 128 px cell.
  Choose 256 px cells for more detail.
- Directions assume the model faces +Z (the glTF convention). A different forward axis just shifts the
  rows; add a `yawOffset`.
- `.gltf` files that reference external `.bin`/textures cannot be read from disk in a browser — export `.glb`.
- All sheets live in memory as canvases until downloaded; for large libraries, generate in batches.
- Not implemented yet: atlas packing across clips (TexturePacker-style), Godot/Unity metadata export,
  palette quantisation for a true pixel-art look. `manifest.json` already carries what such exporters need.
- Code is MIT; the demo asset packs belong to Quaternius — see [CREDITS.md](CREDITS.md).
