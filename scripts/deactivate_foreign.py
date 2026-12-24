#!/usr/bin/env python3
"""Keep the graph inside India's official boundary.

Articles about India mention its neighbours, so extraction yields places in Lahore, Sylhet,
Kathmandu, Sri Lanka, Tibet... Resolve files them under a destination named for that region,
and the destination geocoder (India-only) then anchors "Sri Lanka" to a same-name spot in
Karnataka — so their places were geocoded inside India too, and wrongly.

Two passes:

1. Deactivate every active entity under a FOREIGN_DESTINATIONS destination, plus the
   FOREIGN_POIS listed by (name, destination) because their destination is Indian or ambiguous
   ("Punjab"). Reason and time go in attributes.deactivated_*; nothing is deleted.
2. Clear coordinates that fall outside the official boundary (pipeline/india_boundary.py, PoK and
   Aksai Chin included) and reset geo_tried, so scripts/hackathon_export/geocode_pois.py — which
   now rejects such hits — locates them again. These are Indian places with a wrong geocode
   (Mundgod's Ganden Monastery placed near Lhasa, an Amritsar walk in Lahore).

    PYTHONPATH=. python scripts/deactivate_foreign.py            # dry run: lists what would change
    PYTHONPATH=. python scripts/deactivate_foreign.py --apply

Destinations are matched by exact name. A new wave can add more; extend the lists after
reviewing the dry run.
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from pipeline import db  # noqa: E402
from pipeline.india_boundary import locate  # noqa: E402

FOREIGN_DESTINATIONS = [
    # Bangladesh
    "Bangladesh", "Dhaka", "Sylhet", "Chittagong", "Noakhali",
    # Pakistan (outside PoK / Gilgit-Baltistan)
    "Lahore", "Karachi", "Multan", "Sindh", "Balochistan", "Khyber Pakhtunkhwa", "Taxila Region",
    "Cholistan Desert", "Nagarparkar", "Shangla",
    # Nepal, Bhutan, Tibet/China, Myanmar
    "Nepal", "Kathmandu", "Lumbini", "Nawalparasi", "Bhutan", "Tibet", "Ngari Prefecture",
    "Zanda County", "China", "Tang Dynasty China", "Ningbo", "Myanmar",
    # Sri Lanka
    "Sri Lanka", "Jaffna", "Kantalai", "Polonnaruwa", "Anuradhapura", "Sigiriya", "Central Highlands",
    "Sinharaja",
    # elsewhere
    "Afghanistan", "Badakhshan", "Samarkand", "Cocos (Keeling) Islands", "Borneo", "Leyte", "Zambales",
    "Glasgow", "Augsburg", "Copenhagen", "Cowes", "Byzantine Constantinople", "Mycenaean Greece",
]

FOREIGN_POIS = [  # (entity name, destination name)
    ("Faisalabad", "Punjab"),
]

REASON = "outside India's official boundary (deactivate_foreign)"


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--apply", action="store_true")
    args = ap.parse_args()

    with db.connect() as c:
        found = {r["name"] for r in c.execute(
            "select name from destinations where name = any(%s)", (FOREIGN_DESTINATIONS,)).fetchall()}
        missing = sorted(set(FOREIGN_DESTINATIONS) - found)
        if missing:
            print(f"[foreign] not in DB (fine): {', '.join(missing)}")

        foreign = c.execute(
            """select p.id, p.name, d.name as dest from points_of_interest p
               join destinations d on d.id = p.destination_id
               where p.is_active and (d.name = any(%s)
                     or (p.name, d.name) in (select * from unnest(%s::text[], %s::text[])))
               order by d.name, p.name""",
            (FOREIGN_DESTINATIONS, [n for n, _ in FOREIGN_POIS], [d for _, d in FOREIGN_POIS])).fetchall()
        foreign_ids = {r["id"] for r in foreign}

        geo = c.execute(
            """select p.id, p.name, p.lat, p.lng, d.name as dest from points_of_interest p
               join destinations d on d.id = p.destination_id
               where p.is_active and p.lat is not null and p.lng is not null""").fetchall()
        misplaced = [r for r in geo if r["id"] not in foreign_ids and locate(r["lat"], r["lng"])[0] is None]

        print(f"[foreign] {len(foreign)} entities to deactivate under {len({r['dest'] for r in foreign})} destinations")
        print(f"[foreign] {len(misplaced)} Indian entities geocoded outside the boundary -> coordinates cleared:")
        for r in misplaced:
            print(f"    {r['name']} ({r['dest']}) at {float(r['lat']):.2f},{float(r['lng']):.2f}")

        if not args.apply:
            print("[foreign] dry run — pass --apply to write")
            return 0
        c.execute(
            "update points_of_interest set is_active = false, updated_at = now(), "
            "attributes = coalesce(attributes,'{}'::jsonb) || jsonb_build_object("
            "'deactivated_reason', %s::text, 'deactivated_at', now()::text) where id = any(%s)",
            (REASON, list(foreign_ids)))
        c.execute(
            "update points_of_interest set lat = null, lng = null, updated_at = now(), "
            "attributes = coalesce(attributes,'{}'::jsonb) - 'geo_tried' where id = any(%s)",
            ([r["id"] for r in misplaced],))
        c.commit()
    print(f"[foreign] APPLIED: deactivated {len(foreign_ids)}, cleared {len(misplaced)} coordinates. "
          "Next: geocode_pois.py, score.py, the exports.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
