# Bundled demo set

This folder exists so the **hosted demo** (GitHub Pages) works out of the box: it contains the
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

## Licence

These files are **CC0 1.0 Universal** (public domain) by [Quaternius](https://quaternius.com) —
see [NOTICE.md](NOTICE.md) for the exact designation and links. CC0 permits redistribution, including
in this repository; attribution is not required but is given anyway.

The project's own code is MIT (see `../LICENSE`). The assets are not covered by it, because they are
not ours to license — they are already public domain.

If a maintainer of the upstream pack ever asks for the binaries to be removed, they will be removed
and the hosted demo will fall back to third-party CC-BY sample models. The tool itself needs none of
them: drag in any `.glb` and it works.

## Want the full 27-character library?

Download the packs yourself, export `.glb`, then:

```bash
python tools/setup_assets.py <your-export-dir>
```

That writes a fresh `models/library.json` pointing at `models/characters/**` (those paths are
gitignored, so your full library stays local).
