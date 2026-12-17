"""Install the optional demo asset library (not redistributed with this repo).

The demo models are third-party free assets (Quaternius Universal Base Characters /
Modular Character Outfits / Universal Animation Library). Download them yourself,
export them as .glb, and lay them out like this:

    <SRC>/characters/women/*.glb
    <SRC>/characters/men/*.glb
    <SRC>/characters/monsters/*.glb
    <SRC>/characters/Superhero_Male.glb   (optional, UAL-compatible hero)
    <SRC>/characters/Mannequin_F.glb      (optional)
    <SRC>/animations/UAL1.glb             (Universal Animation Library, 43 clips)
    <SRC>/animations/retarget_women.json  (bake with tools/bake_retarget.py)
    <SRC>/animations/retarget_men.json

Usage:
    python tools/setup_assets.py <SRC>
    # or set G2S_ASSET_SRC and run without arguments

Only files that exist are copied; anything missing is simply skipped, and the app
degrades gracefully (drag your own .glb into the page instead).
"""
import json, os, shutil, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = sys.argv[1] if len(sys.argv) > 1 else os.environ.get("G2S_ASSET_SRC", "")

WOMEN = [("Adventurer", "女·冒险者"), ("Casual", "女·休闲"), ("Formal", "女·礼服"), ("Medieval", "女·中世纪"),
         ("Punk", "女·朋克"), ("SciFi", "女·科幻"), ("Soldier", "女·军装"), ("Suit", "女·西装"),
         ("Witch", "女·女巫"), ("Worker", "女·工人")]
MEN = [("Adventurer", "男·冒险者"), ("Beach", "男·海滩"), ("Casual", "男·休闲"), ("Casual2", "男·休闲2"),
       ("Farmer", "男·农夫"), ("King", "男·国王"), ("Punk", "男·朋克"), ("Spacesuit", "男·宇航服"),
       ("Suit", "男·西装"), ("Swat", "男·特警"), ("Worker", "男·工人")]
HERO = [("Superhero_Male", "超级英雄", "hero/Superhero_Male"), ("Mannequin_F", "女性素体", "hero/Mannequin_F")]
MONSTERS = [("George", "怪物·George"), ("Leela", "怪物·Leela"), ("Mike", "怪物·Mike"), ("Stan", "怪物·Stan")]


def cp(src_rel, dst_rel):
    s = os.path.join(SRC, src_rel)
    d = os.path.join(ROOT, dst_rel)
    os.makedirs(os.path.dirname(d), exist_ok=True)
    if not os.path.exists(s):
        print("  ! missing", s)
        return False
    shutil.copyfile(s, d)
    return True


def copy_dir(sub, dest):
    d = os.path.join(SRC, "characters", sub)
    if not os.path.isdir(d):
        print("  ! missing dir", d)
        return
    for fn in sorted(os.listdir(d)):
        if fn.lower().endswith(".glb"):
            cp(f"characters/{sub}/{fn}", f"models/characters/{dest}/{fn}")


def main():
    if not SRC:
        print(__doc__)
        sys.exit(2)
    for sub, dest in (("women", "women"), ("men", "men"), ("monsters", "monsters")):
        copy_dir(sub, dest)
    for fn in ("Superhero_Male.glb", "Mannequin_F.glb"):
        cp(f"characters/{fn}", f"models/characters/{fn}")
    for fn in ("UAL1.glb", "retarget_women.json", "retarget_men.json"):
        cp(f"animations/{fn}", f"models/animations/{fn}")

    chars = []
    for name, label in WOMEN:
        chars.append({"key": f"women/{name}", "group": "women", "name": name, "label": label,
                      "url": f"models/characters/women/{name}.glb", "rig": "women"})
    for name, label in MEN:
        chars.append({"key": f"men/{name}", "group": "men", "name": name, "label": label,
                      "url": f"models/characters/men/{name}.glb", "rig": "men"})
    for name, label, key in HERO:
        chars.append({"key": key, "group": "hero", "name": name, "label": label,
                      "url": f"models/characters/{name}.glb", "rig": "ual"})
    for name, label in MONSTERS:
        chars.append({"key": f"monster/{name}", "group": "monster", "name": name, "label": label,
                      "url": f"models/characters/monsters/{name}.glb", "rig": "own"})

    lib = {"ual": "models/animations/UAL1.glb",
           "retarget": {"women": "models/animations/retarget_women.json", "men": "models/animations/retarget_men.json"},
           "characters": chars}
    with open(os.path.join(ROOT, "models/library.json"), "w", encoding="utf-8") as f:
        json.dump(lib, f, ensure_ascii=False, indent=1)
    print("library:", len(chars), "characters written")


if __name__ == "__main__":
    main()
