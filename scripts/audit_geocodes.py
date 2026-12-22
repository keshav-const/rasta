#!/usr/bin/env python3
"""Reset entity coordinates that sit outside their destination's anchored area.

Needs anchors from scripts/geocode_destinations.py. An anchor only judges a destination's
entities when the entities themselves agree with it — at least MIN_AGREE of them inside its
radius (and >= 2) — or, for a minority anchor, when the outside points are scatter rather than a
rival place (inside >= MIN_CLUSTER_INSIDE and >= RIVAL_RATIO x the densest outside cluster).
Otherwise the anchor might be the wrong place, so the destination is reported as contested and
left alone.

    PYTHONPATH=. python scripts/audit_geocodes.py            # dry run
    PYTHONPATH=. python scripts/audit_geocodes.py --apply    # backup -> reset -> re-geocodable

--apply backs up every reset coordinate to scripts/batches/audits/geocodes_<ts>.jsonl, sets
lat/lng to null, records attributes.geo_rejected {lat,lng,km,radius_km,at}, and clears
attributes.geo_tried so the (now anchor-aware) geocoder re-tries them:
    PYTHONPATH=. python scripts/hackathon_export/geocode_pois.py
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import math
import random
import sys
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from pipeline import db  # noqa: E402

MIN_AGREE = 0.5
MIN_CLUSTER_INSIDE = 5      # a minority anchor needs at least this many agreeing entities
RIVAL_RATIO = 2.0           # ...and at least twice the largest cluster among the outside points
CLUSTER_KM = 50.0


def max_cluster(rows: list[dict]) -> int:
    """Size of the densest group of points (each point + neighbours within CLUSTER_KM)."""
    best = 0
    for a in rows:
        n = sum(1 for b in rows if km(a["lat"], a["lng"], b["lat"], b["lng"]) <= CLUSTER_KM)
        best = max(best, n)
    return best
AUDIT_DIR = ROOT / "scripts" / "batches" / "audits"


def km(lat1, lon1, lat2, lon2) -> float:
    r = math.radians
    h = math.sin(r(lat2 - lat1) / 2) ** 2 + math.cos(r(lat1)) * math.cos(r(lat2)) * math.sin(r(lon2 - lon1) / 2) ** 2
    return 2 * 6371 * math.asin(min(1.0, math.sqrt(h)))


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--apply", action="store_true")
    ap.add_argument("--samples", type=int, default=15)
    args = ap.parse_args()

    with db.connect() as c:
        rows = c.execute(
            """select p.id, p.name, p.lat, p.lng, d.slug, d.lat as dlat, d.lng as dlng,
                      (d.stats -> 'geo' ->> 'radius_km')::float as radius
               from points_of_interest p join destinations d on d.id = p.destination_id
               where p.is_active and p.lat is not null and d.lat is not null
                 and d.stats -> 'geo' ? 'radius_km'""").fetchall()
        unanchored = c.execute(
            """select count(*) n from points_of_interest p join destinations d on d.id=p.destination_id
               where p.is_active and p.lat is not null and (d.lat is null or not (d.stats -> 'geo' ? 'radius_km'))"""
        ).fetchone()["n"]

    by = defaultdict(list)
    for r in rows:
        by[r["slug"]].append({**r, "km": km(r["dlat"], r["dlng"], r["lat"], r["lng"])})

    reset, contested, rescued = [], [], 0
    for slug, rs in by.items():
        inside = sum(1 for r in rs if r["km"] <= r["radius"])
        outside = [r for r in rs if r["km"] > r["radius"]]
        trusted = inside >= 2 and inside / len(rs) >= MIN_AGREE
        if not trusted and inside >= MIN_CLUSTER_INSIDE:
            # Minority anchor, but are the outside points a RIVAL place or just scatter? Bir: 15
            # inside vs 22 outside spread over Kerala, Ladakh and the Andamans — no rival cluster.
            rival = max_cluster(outside)
            if inside >= RIVAL_RATIO * rival:
                trusted, rescued = True, rescued + 1
        if not trusted:
            contested.append((slug, inside, len(rs)))
            continue
        reset += outside

    print(f"[geo-audit] geocoded entities checked: {len(rows)} in {len(by)} anchored destinations "
          f"({unanchored} more in unanchored destinations, not judged)")
    print(f"[geo-audit] outside their destination's radius -> reset: {len(reset)}")
    print(f"[geo-audit] minority anchors trusted because the outside points are scatter, not a rival place: {rescued}")
    print(f"[geo-audit] contested anchors (entities disagree, left alone): {len(contested)} destinations, "
          f"{sum(n for _, _, n in contested)} entities")
    random.seed(3)
    for r in random.sample(reset, min(args.samples, len(reset))):
        print(f"   - {r['name'][:38]:38} [{r['slug']}] {r['km']:.0f} km away (radius {r['radius']:.0f})")
    for slug, inside, n in sorted(contested, key=lambda x: -x[2])[:8]:
        print(f"   ? contested {slug}: {inside}/{n} inside")

    if not args.apply:
        print("[geo-audit] dry run — nothing changed. Re-run with --apply.")
        return 0

    AUDIT_DIR.mkdir(parents=True, exist_ok=True)
    backup = AUDIT_DIR / f"geocodes_{dt.datetime.now():%Y%m%d_%H%M%S}.jsonl"
    with backup.open("w") as fh:
        for r in reset:
            fh.write(json.dumps({"id": str(r["id"]), "name": r["name"], "slug": r["slug"],
                                 "lat": r["lat"], "lng": r["lng"], "km": round(r["km"], 1)}) + "\n")
    with db.connect() as c:
        for r in reset:
            c.execute(
                """update points_of_interest set lat=null, lng=null,
                   attributes = (coalesce(attributes,'{}'::jsonb) - 'geo_tried')
                     || jsonb_build_object('geo_rejected', jsonb_build_object(
                          'lat', %s::float, 'lng', %s::float, 'km', %s::float, 'radius_km', %s::float, 'at', now()::text))
                   where id=%s""",
                (r["lat"], r["lng"], round(r["km"], 1), r["radius"], r["id"]))
        c.commit()
    print(f"[geo-audit] APPLIED: reset {len(reset)} coordinates (backup {backup.relative_to(ROOT)}). "
          f"Now run scripts/hackathon_export/geocode_pois.py")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
