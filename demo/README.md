# Bundled demo set

This folder exists so the **hosted demo** (GitHub Pages) has something to render: it contains the
smallest set that still shows the full pipeline — a Universal Animation Library skeleton with its
43 clips, the two retargeted clip sets, and three characters (one per rig mode).

| File | What it is | Rig mode |
| --- | --- | --- |
| `UAL1.glb` | Quaternius Universal Animation Library, 43 clips | `ual` source |
| `retarget_women.json` | those 43 clips retargeted onto the modular female skeleton | `women` |
| `retarget_men.json` | same, onto the modular male skeleton | `men` |
| `characters/Casual_female.glb` | modular female character | `women` |
| `characters/Swat_male.glb` | modular male character | `men` |
| `characters/Superhero_Male.glb` | hero that carries the UAL skeleton itself | `ual` |

## Credit / licence

The 3D models and animations are free assets by **[Quaternius](https://quaternius.com)**
(*Universal Base Characters*, *Modular Character Outfits*, *Universal Animation Library*).
They are included here **only as a demo of this tool's output**, not as an asset pack: no re-licensing
is claimed over them, and they are not offered for redistribution on their own. If you redistribute
this repository, keep this notice, or delete the folder — the tool works fine without it (drag in any
`.glb` instead).

All code in this project is MIT (see `../LICENSE`); the assets are **not** covered by that licence.

## Want the full 27-character library?

Download the packs yourself, export `.glb`, then:

```bash
python tools/setup_assets.py <your-export-dir>
```

That writes a fresh `models/library.json` pointing at `models/characters/**`, and this folder is ignored.
