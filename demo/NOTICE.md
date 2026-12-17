# Third-party assets in this folder — licence notice

## Quaternius packs (CC0 1.0 Universal)

The `.glb` files in `demo/` come from free packs by **Quaternius**:

- Universal Animation Library — https://quaternius.com/packs/universalanimationlibrary.html
- Universal Base Characters — https://quaternius.com/packs/universalbasecharacters.html
- Modular Character Outfits — https://quaternius.com/packs/modularcharacteroutfits.html

Both the pack pages and the itch.io listings state the licence as
**CC0 1.0 Universal (public domain dedication)** —
<https://creativecommons.org/publicdomain/zero/1.0/> —
i.e. *"Free to use in personal, educational and commercial projects."*

CC0 waives all copyright and related rights, which includes redistribution: these files may be
copied, modified and re-published, for any purpose, without permission and **without any attribution
requirement**. The credit below is given because it is the decent thing to do, not because the licence
demands it.

> Assets by Quaternius — https://quaternius.com

### What is in here

| File | Pack | Notes |
| --- | --- | --- |
| `UAL1.glb` | Universal Animation Library | 43 clips sampled from the Standard (free) tier |
| `retarget_women.json` / `retarget_men.json` | derived from UAL1 | baked by this project's `tools/bake_retarget.py`; derivative data, also CC0 |
| `characters/Casual_female.glb`, `characters/Swat_male.glb` | Modular Character Outfits / Universal Base Characters | |
| `characters/Superhero_Male.glb` | Universal Base Characters | |

### If the upstream author ever objects

The maintainers of this repository consider the CC0 designation on the pack pages to be the operative
licence. If Quaternius asks for the binaries to be removed from this repository, they will be removed
and the hosted demo will fall back to third-party CC-BY sample models. Nothing else in the project
depends on them — the tool works with any `.glb` the user supplies.

---

## Sample models used by external mirrors

`Fox.glb` and `CesiumMan.glb` (used by the drchen.online mirror only, not shipped here) are from the
Khronos glTF Sample Assets and are **CC-BY 4.0** — attribution required:
© 2014 tomkranis (Fox), © 2017 Cesium (CesiumMan), via
<https://github.com/KhronosGroup/glTF-Sample-Assets>.
