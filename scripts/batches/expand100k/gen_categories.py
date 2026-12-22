#!/usr/bin/env python3
"""Generate Wikipedia category batch files for the 100k-POI expansion.

Crosses per-domain category-name TEMPLATES with every Indian state/UT, plus a set of
national-level categories (textiles, crafts, cuisines, dances, festivals that Wikipedia
files at the India level rather than per state). Writes one file per domain into this
directory. Non-existent categories cost nothing downstream — the ingester's
`category_titles()` just returns 0 titles and logs a miss — so we favour breadth.

    python scripts/batches/expand100k/gen_categories.py
    # then, in waves:
    bash scripts/run_expand.sh wikipedia category scripts/batches/expand100k/monuments.txt 30

Re-running overwrites the generated files (idempotent).
"""
from __future__ import annotations

from pathlib import Path

HERE = Path(__file__).resolve().parent

STATES = [
    "Andhra Pradesh", "Arunachal Pradesh", "Assam", "Bihar", "Chhattisgarh", "Goa",
    "Gujarat", "Haryana", "Himachal Pradesh", "Jharkhand", "Karnataka", "Kerala",
    "Madhya Pradesh", "Maharashtra", "Manipur", "Meghalaya", "Mizoram", "Nagaland",
    "Odisha", "Punjab", "Rajasthan", "Sikkim", "Tamil Nadu", "Telangana", "Tripura",
    "Uttar Pradesh", "Uttarakhand", "West Bengal", "Delhi", "Jammu and Kashmir",
    "Ladakh", "Puducherry", "Chandigarh", "Andaman and Nicobar Islands",
]

# Domain -> list of (template, variants). {s} is substituted per state. Variants let us try
# both "in <state>" and "of <state>" where Wikipedia's naming is inconsistent.
DOMAINS: dict[str, list[str]] = {
    "monuments": [
        "Forts in {s}", "Palaces in {s}", "Monuments and memorials in {s}",
        "Mausoleums in {s}", "Archaeological sites in {s}", "Stepwells in {s}",
        "Gates in {s}", "Havelis in {s}",
    ],
    "temples": [
        "Hindu temples in {s}", "Jain temples in {s}", "Churches in {s}",
        "Mosques in {s}", "Gurdwaras in {s}", "Buddhist temples in {s}",
        "Pilgrimage sites in {s}",
    ],
    "nature": [
        "National parks of {s}", "Wildlife sanctuaries of {s}", "Bird sanctuaries of {s}",
        "Tiger reserves of {s}", "Waterfalls of {s}", "Lakes of {s}", "Beaches of {s}",
        "Hill stations in {s}", "Mountain passes of {s}", "Caves of {s}",
        "Rivers of {s}", "Dams in {s}", "Gardens in {s}",
    ],
    "culture": [
        "Festivals in {s}", "Folk dances of {s}", "Tourist attractions in {s}",
        "Museums in {s}", "Culture of {s}", "Tribal communities of {s}",
        "Music of {s}", "Theatre in {s}",
    ],
    "food": ["{s} cuisine", "Cuisine of {s}"],
}

# India-level categories Wikipedia keeps centrally (not per state).
NATIONAL: dict[str, list[str]] = {
    "textiles_crafts": [
        "Textile arts of India", "Indian handicrafts", "Indian handlooms",
        "Saris", "Indian embroidery", "Woven fabrics of India", "Indian silk",
        "Handicrafts of India", "Pottery in India", "Metalwork of India",
        "Wood carving of India", "Indian jewellery", "Geographical indications in India",
    ],
    "performing_arts": [
        "Indian folk dances", "Classical dances of India", "Indian folk music",
        "Folk theatre of India", "Martial arts of India", "Puppetry in India",
    ],
    "festivals_food": [
        "Hindu festivals", "Festivals in India", "Harvest festivals in India",
        "Indian cuisine", "Indian breads", "Indian sweets", "Street food in India",
        "Regional cuisine of India", "Indian rice dishes",
    ],
}


def write(name: str, lines: list[str], header: str) -> int:
    path = HERE / f"{name}.txt"
    seen, uniq = set(), []
    for ln in lines:
        if ln not in seen:
            seen.add(ln); uniq.append(ln)
    body = f"# {header}\n" + "\n".join(uniq) + "\n"
    path.write_text(body, encoding="utf-8")
    return len(uniq)


def main() -> None:
    total = 0
    for domain, templates in DOMAINS.items():
        cats = [t.format(s=s) for s in STATES for t in templates]
        n = write(domain, cats, f"{domain}: {len(templates)} templates x {len(STATES)} states/UTs")
        total += n
        print(f"[gen] {domain}.txt -> {n} categories")
    for name, cats in NATIONAL.items():
        n = write(name, cats, f"{name}: national-level Wikipedia categories")
        total += n
        print(f"[gen] {name}.txt -> {n} categories")
    print(f"[gen] total {total} categories across {len(DOMAINS) + len(NATIONAL)} domain files")


if __name__ == "__main__":
    main()
