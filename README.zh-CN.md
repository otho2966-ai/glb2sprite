# glb2sprite

**把任意带骨骼的 `.glb` 角色，在浏览器里一键转成 8 方向 2D 精灵表 —— 无需构建、无需上传。**

[English README](README.md) · [许可证](LICENSE) · [素材来源](CREDITS.md)

![glb2sprite 界面](docs/screenshots/ui_results.png)

glb2sprite 用正交相机固定在**斜上方 45°**（水平方位 45° + 俯角 45°），把 3D 模型旋转 8 个朝向、
按每个动作的每一帧采样，然后拼成**每个动作一张 PNG**：**行 = 方向，列 = 帧**，透明背景。
这正是 2.5D / 等距 / 俯视角游戏做「纸片人」需要的素材。

全部计算在本机浏览器完成，配合一个零依赖的静态服务器，任何模型都不会被上传。

---

## 解决什么问题

2.5D 游戏（俯视角、等距、战术、ARPG）需要廉价的 2D 精灵图，但美术管线只给你 3D 资产。
手工做「8 个朝向 × 几十个动作 × 几十帧」根本不现实。glb2sprite 把整件事自动化：

- 相机只选一次，所有动作沿用同一套参数，因此各张精灵表的像素尺度和视角完全一致，可以随意互换；
- 与骨架解耦：自动识别骨架，能套用内置动作库就用，否则直接用 GLB 自带的动画，再不行就出静态 T-pose；
- 输出 `manifest.json`，带帧数、每行世界朝向、脚底锚点像素和相机参数，引擎侧不需要猜。

## 快速开始

**在线试用：** https://otho2966-ai.github.io/glb2sprite/ —— 无需安装，直接把自己的 `.glb` 拖进去
（示例素材不在线上托管，见下文）。

本地运行需要 **Node.js 18+**，无任何 npm 依赖。

```bash
git clone https://github.com/<you>/glb2sprite.git
cd glb2sprite
node server.mjs --open        # → http://127.0.0.1:4175/
```

Windows 下也可以直接双击 **`start-glb2sprite.bat`**；`npm start` 等价。

> 直接双击 `index.html` 用 `file://` 打开是不行的 —— ES Module 和 `.glb` 必须走 `http://`。
> 这也是那个小服务器的唯一用途。

启动后把 `.glb` 拖进页面、点「选择本地 GLB 文件…」，或从内置示例角色里选一个（见下文*示例素材*）。

## 输出规格

| 参数 | 默认 | 说明 |
| --- | --- | --- |
| 相机 | 斜上方 45°（方位 45° / 俯角 45°，正交） | 另有 30°、平视 0°、带垂直拉伸的等距游戏预设 |
| 方向 | 固定 8 个 | 行 0 = 正面，每往下一行 +45° |
| 单元格 | 128 px | 64 / 128 / 256 |
| 超采样 | 2× | 256 渲染后高质量缩到 128，边缘更干净 |
| 帧率 | 12 FPS | 1–30 |
| 着色 | 柔光（Lambert + 相机侧三灯，无阴影） | 或无光照（材质颜色 / 贴图 / 顶点色） |
| 背景 | 透明 | alpha PNG |

- **一个动作一张 PNG**，如 `women_Casual__Walk_Loop__128px_8dir_12fps.png` → `8 行 × N 列`，
  每格 `cell × cell`，透明背景。
- 循环动作按整周期采样、不含重复末帧；一次性动作包含结束帧；T-pose 固定 1 帧。
- **身高归一**：高于目标身高（默认成人 1.8 m）的模型等比缩小，矮的保持原样（也可强制缩放）。
- **自动拉远兜底**：渲染后检查每格四边是否被裁切；若某个动作超框（倒地、跳跃、大怪物），
  只对该动作以 ×1.15 步进拉远重渲，并把修正量写进 manifest。
- **水位动作**：游泳等位于地面以下的动作整表上抬，保证全身在画格内。
- **下载全部** → ZIP 内含全部 PNG + `manifest.json` + `README.txt`。

### 表结构

```
            第 0 帧   第 1 帧   第 2 帧   ...   （时间 →）
行 0  正面     ▢        ▢        ▢
行 1  右前 45° ▢        ▢        ▢
行 2  右侧 90° ▢        ▢        ▢
行 3  右后 135°▢        ▢        ▢
行 4  背面 180°▢        ▢        ▢
行 5  左后 225°▢        ▢        ▢
行 6  左侧 270°▢        ▢        ▢
行 7  左前 315°▢        ▢        ▢
```

行是**相对镜头**的（行 0 正面朝向镜头）。manifest 每行同时给出 `relativeYawDeg` 与 `worldYawDeg`，
可以整体偏移到你自己游戏的世界朝向。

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

`anchorPx` 是角色脚底落地的像素位置，引擎侧按它对齐精灵即可。

![行走动作预览](docs/screenshots/preview_women_Casual_Walk_Loop.png)

## 骨架自动识别

新模型无需任何配置，加载时按骨架匹配：

| 模式 | 触发条件 | 使用动作 |
| --- | --- | --- |
| `ual` | 含 Universal Animation Library 全套骨骼（65 根） | 内置 UAL 动作集原样套用 |
| `women` / `men` | 模块化女（51 关节）/ 男（49 关节）骨架 | 内置离线重定向动作（JSON） |
| `own` | 都不匹配，但 GLB 自带 `animations` | 模型自带动作 |
| `none` | 都不匹配且无动画 | 静态 T-pose，8 方向各 1 帧 |

也就是说：任意自带动画的 GLB 开箱可用；Quaternius 系角色额外白拿一整套 43 段动作；
全新骨架可以用 `tools/bake_retarget.py` 烘焙一套重定向数据，并在 `src/rig.js` 的 `detectRig()` 注册。

## 示例素材

`demo/` 里打包了一套素材，让线上演示和 clone 下来的副本开箱就能用：Universal Animation Library 的 43 段动作、女/男两份重定向数据，以及 3 个角色（女性 / 男性 / UAL 英雄，分别对应三种骨架识别模式）。这些文件是 [Quaternius](https://quaternius.com) 以 **CC0 1.0 Universal（公有领域）** 发布的，可自由再分发，署名为礼貌而非义务，声明见 [`demo/NOTICE.md`](demo/NOTICE.md)。

完整的 27 个角色**不在**仓库里，想用全套请自行下载后本地安装：

```bash
python tools/setup_assets.py <导出的 glb 目录>
```

缺了任何素材也没关系：页面会自动降级，直接拖入自己的 `.glb` 即可。

## 目录结构

```
index.html               界面：选模型 / 缩放 / 动作列表 / 输出设置 / 进度 / 预览 / 结果卡片
server.mjs               零依赖静态服务器（端口 4175，--open 自动开浏览器）
start-glb2sprite.bat     Windows 启动脚本
src/main.js              UI 逻辑、生成流程、结果卡片、预览播放、ZIP 下载、__forge 调试 API
src/rig.js               骨架识别、动作构造、骨骼名清洗、包围盒测量、实例创建
src/renderer.js          SpriteRenderer：相机预设、帧计划、逐方向渲染、拼表
src/zip.js               极简 ZIP 写入器（STORE + UTF-8 文件名 + CRC32）
vendor/                  three.js r169 + GLTFLoader / SkeletonUtils / BufferGeometryUtils
models/library.json      示例角色索引（仅元数据）
tools/bake_retarget.py   离线重定向烘焙：源动作 → 目标骨架 JSON
tools/verify_retarget.py 烘焙结果的数值 FK 校验（有失败项返回非 0）
tools/setup_assets.py    安装本地示例素材
tools/*.mjs              CDP 调试脚本：截图、刷新、导出单张精灵表、导出 ZIP
```

## 技术要点（踩过的坑）

- **模块化女性骨架腿根挂错层级**：Quaternius 女性骨架的 `UpperLeg.L/R` 挂在 `Root` 下而不是 `Hips`
  下。纯旋转重定向后，骨盆一蹲一倒身体就跑了、腿留在原地 → 腿部脱节、网格被拉长。
  处理办法是同时烘焙腿根的**局部位置轨道**，并让所有局部旋转相对**真实 glTF 父级**求解。
- **双手接触类动作对不准**：不同骨架肩宽、臂长差异很大，纯旋转复制会让双手交叉或穿模。
  对持枪 / 驾驶 / 坐姿等动作引入**解析式两骨 IK** 求解期望世界手腕位置，接触误差压到 1 mm 内。
- **女性臀部蒙皮权重**：原模型臀部 80/84 个顶点主权重绑在大腿上，抬腿时屁股会跟着转。
  运行时按绑定姿态圈定臀后区域，把权重平滑迁移到 `Hips`（不改 GLB 文件本身）。
- **极端姿态收敛**：个别源动作是「深度鞠躬 + 大幅扭转」，在细身角色上会折叠成一团；
  对该动作的脊柱链按 0.35、颈/头/肩按 0.50 阻尼后重建，保留站姿、只留自然前倾。

`tools/verify_retarget.py` 会对 43 段动作 × 男女骨架做全量 FK 比对，失败即非 0 退出。

## 调试 API

控制台（或通过 CDP）可用 `window.__forge`：

```js
__forge.summary()                                   // 当前模型、骨架模式、身高、结果
await __forge.selectModel('women/Casual')
__forge.setCfg({ fps: 6, cell: 128, ss: 2, shading: 'soft' })
__forge.setClips(['Walk_Loop', 'Idle_Loop'])
await __forge.generate()                            // Promise<boolean>
__forge.openPreview('Walk_Loop')
await __forge.buildZipBlob()                        // 返回 ZIP Blob
```

无头验证时用独立端口 + 独立 `--user-data-dir` 启动 Chrome（不要用 9222，常被日常 Chrome 占用），
例如 `--remote-debugging-port=9335 --user-data-dir=./.tmp-profile`，再运行
`CDP_PORT=9335 node tools/dump_all.mjs`。

## 注意 / 待办

- 45° 取景要容纳全部人类动作（含倒地时偏离原点约 1.8 m），所以 128 格里成人约 42 px 高；
  想要更高细节请把单元格设为 256。
- 方向假设模型正面朝 +Z（glTF 常规）。朝向不同的模型整体会偏，可加 `yawOffset` 校正。
- 引用外部 `.bin` / 贴图的 `.gltf` 在浏览器里读不了，请导出 `.glb`。
- 全部精灵表以 canvas 常驻内存，整套动作建议分批生成。
- 尚未实现：跨动作打图集（TexturePacker 式）、Godot / Unity 元数据导出、调色板量化（真正的像素风）。
  `manifest.json` 已经带上了这些导出器需要的信息。
- 代码为 MIT；示例素材版权归 Quaternius，见 [CREDITS.md](CREDITS.md)。
