"""Build the independent quest index from a pinned Open GTA 6 Map snapshot.

Open GTA 6 Map by fbritoferreira & contributors, CC BY 4.0.
https://github.com/fbritoferreira/gta6
https://creativecommons.org/licenses/by/4.0/

Pass the checkout's public/data directory to work offline.
"""

import argparse
import json
import math
import re
import urllib.request
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / "docs" / "assets"
REVISION = "754e2987f6cec73b1ddcbf661d5c7b574eb237e3"
DATA = f"https://raw.githubusercontent.com/fbritoferreira/gta6/{REVISION}/public/data"
EVENT_TITLES = {
    "alvan's ghost": "Призрак Алвана",
    "yard sale (arthur morgan hat)": "Шляпа Артура Моргана на гаражной распродаже",
    "bigfoot": "Бигфут в болотах",
    "alien abduction": "Человек под летающей тарелкой",
    "the san fierro tourist": "Турист из Сан-Фиерро",
    "plane crash": "Крушение самолёта",
    "botched robbery": "Неудачное ограбление",
    "failed heist": "Неудачное ограбление",
}


def read(name, folder):
    if folder:
        return json.loads((folder / name).read_text(encoding="utf-8"))
    with urllib.request.urlopen(f"{DATA}/{name}", timeout=45) as response:
        return json.load(response)


def bearing(x, y, labels):
    """Provide an orientation, never assign a district based on distance."""
    near = min(labels, key=lambda p: math.hypot(x - p["x"], y - p["y"]))
    dx, dy = x - near["x"], y - near["y"]
    if math.hypot(dx, dy) < 450:
        return "Рядом с " + near["name"]
    directions = ["востоку", "северо-востоку", "северу", "северо-западу",
                  "западу", "юго-западу", "югу", "юго-востоку"]
    direction = directions[round(math.atan2(dy, dx) * 4 / math.pi) % 8]
    return f"К {direction} от {near['name']}"


def build(folder):
    locations = read("locations.json", folder)
    translations = read("l10n-ru.json", folder)
    labels = read("basemap-labels.json", ASSETS)
    guides = read("quest-guides.json", ROOT / "scripts")
    index = {p["id"]: p for p in locations}
    if len(index) != len(locations):
        raise ValueError("Duplicate location ID")
    used = set()

    def step(pin, title, text):
        if pin in used:
            raise ValueError(f"Location used twice: {pin}")
        used.add(pin)
        p = index[pin]
        x, y = round(p["x"] * 32 - 16384, 1), round(16384 - p["y"] * 32, 1)
        # A whale sighting just beyond the eastern coastline is in open water.
        if not (-10400 <= x <= 3800 and -9500 <= y <= 10400) and pin != "random-event-824":
            raise ValueError(f"Outside the atlas: {pin}")
        return dict(id=pin, x=x, y=y, area=p.get("area") or bearing(x, y, labels),
                    title=title, text=text)

    for guide in guides:
        guide["steps"] = [step(*row) for row in guide["steps"]]

    # Keep every report as a separate place. Repeated titles share a card,
    # never a guessed spawn point or an invented sequence of objectives.
    by_name = {}
    events = [p for p in locations if p["kind"] == "event"]
    for p in sorted(events, key=lambda p: int(p["id"].rsplit("-", 1)[1])):
        pin, name = p["id"], p["name"].strip()
        if pin in used:
            continue
        title = EVENT_TITLES.get(name.casefold()) or translations["names"].get(p["name"]) or name
        key = title.casefold()
        group = by_name.setdefault(key, dict(id=pin, type="event", title=title,
                                            name=name, alternatives=True, steps=[]))
        if name.casefold() != group["name"].casefold():
            group["aliases"] = (group.get("aliases", "") + " " + name).strip()
        desc = translations["items"].get(pin, {}).get("d", "").strip()
        raw = p.get("description", "")
        chapter = re.search(r"Unlocked: Chapter (\d+)", raw)
        if chapter:
            desc = f"С главы {chapter[1]}. " + desc
        if not desc.strip():
            desc = raw or "Игроки отметили место. Подробностей об условиях встречи пока нет."
        group["steps"].append(step(pin, "", desc.strip()))

    # A few names are much more useful at the top than an alphabetical list.
    highlights = ["random-event-022", "random-event-028", "random-event-186",
                  "random-event-001", "random-event-272"]
    guides.extend(sorted(by_name.values(), key=lambda g:
                         (highlights.index(g["id"]) if g["id"] in highlights else len(highlights),
                          g["title"].casefold())))
    seen = set()
    for g in guides:
        if g["id"] in seen or not g["steps"] or not g["title"] or g["type"] not in ("quest", "event", "vehicle"):
            raise ValueError(g["id"])
        if any(not url.startswith("https://") for url in g.get("links", {}).values()):
            raise ValueError(g["links"])
        seen.add(g["id"])
    if not all(p["id"] in used for p in events):
        raise ValueError("Missing event")
    print(f"{len(guides)} entries, {len(used)} locations, including {len(events)} event reports.")
    return guides


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path, nargs="?")
    entries = build(parser.parse_args().folder)
    lines = [json.dumps(g, ensure_ascii=False, separators=(",", ":"), allow_nan=False) for g in entries]
    (ASSETS / "quests.json").write_text("[\n" + ",\n".join(lines) + "\n]\n", encoding="utf-8")
