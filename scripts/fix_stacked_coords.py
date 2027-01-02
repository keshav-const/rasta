#!/usr/bin/env python3
"""Repair coordinates the old geocoder got wrong. Dry run by default; --apply writes.

Before 2027-01 the geocoder took a provider's first hit without checking what it was. When a
place isn't in OSM, "Harni Mahadev Temple, Bhilwara, India" falls back to the town, so the
temple was saved at Bhilwara's centre, on top of every other unknown Bhilwara place. 9,889 of
23,236 mapped places (43%) shared their exact coordinates with another place.

Three buckets, in this order:

  1. not a place: dishes, sports and other non-POI entities carrying coordinates. They belong
     to a city through destination_id, not to a point. Coordinates cleared.
  2. false match: a stacked point whose place is >150 km from its own destination's centre, or
     whose destination sits on the "India centroid" fallback (22.687581, 79.370366) so nothing
     can vouch for it (one Kerala point held 50 temples from across India, Tungnath included).
     Coordinates cleared and geo_tried reset, so the fixed geocoder tries them again.
  3. approximate: every other stacked point, and any point within 0.4 km of its destination's
     centre. The point is kept (the map's density stays true to the city) and flagged
     attributes.geo_precision = 'approximate'; the map draws it as a hollow ring and
     `geocode_pois.py --approximate` tries to upgrade it to the real location.

Destinations that sit on the India centroid have their coordinates cleared too, so
geocode_destinations.py places them properly.

A CSV of every changed row's previous coordinates is written first (scripts/batches/), so the
whole change can be undone.

    python scripts/fix_stacked_coords.py            # counts only
    python scripts/fix_stacked_coords.py --apply
"""
from __future__ import annotations

import argparse
import csv
import datetime as dt
import sys
from pathlib import Path

sys.path.insert(0, "/Users/admin/Downloads/ts")
from pipeline import db  # noqa: E402

CENTROID = (22.687581, 79.370366)
FAR_KM = 150
CENTRE_KM = 0.4
BACKUP_DIR = Path("/Users/admin/Downloads/ts/scripts/batches")

KM = "111.2 * sqrt(power(p.lat - d.lat, 2) + power((p.lng - d.lng) * cos(radians(p.lat)), 2))"
ON_CENTROID = f"(abs(d.lat - {CENTROID[0]}) < 1e-5 and abs(d.lng - {CENTROID[1]}) < 1e-5)"

CLASSIFY = f"""
with stacked as (
    select lat, lng from points_of_interest
    where is_active and lat is not null group by lat, lng having count(*) > 1
)
select p.id, p.lat, p.lng, p.entity_type,
       case
         when p.entity_type not in ('poi', 'activity') then 'not_a_place'
         when s.lat is not null and (d.lat is null or {ON_CENTROID} or {KM} > {FAR_KM}) then 'false_match'
         when s.lat is not null or (d.lat is not null and {KM} < {CENTRE_KM}) then 'approximate'
       end as bucket
from points_of_interest p
join destinations d on d.id = p.destination_id
left join stacked s on s.lat = p.lat and s.lng = p.lng
where p.is_active and p.lat is not null
"""


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--apply", action="store_true")
    args = ap.parse_args()

    with db.connect() as c:
        rows = [dict(r) for r in c.execute(CLASSIFY).fetchall()]
        rows = [r for r in rows if r["bucket"]]
        dests = [dict(r) for r in c.execute(
            f"select id, name, lat, lng from destinations d where {ON_CENTROID}").fetchall()]

        counts: dict[str, int] = {}
        for r in rows:
            counts[r["bucket"]] = counts.get(r["bucket"], 0) + 1
        print(f"[fix] {counts}; destinations on the India centroid: {len(dests)}")
        if not args.apply:
            print("[fix] dry run - pass --apply to write")
            return 0

        stamp = dt.datetime.now().strftime("%Y%m%d_%H%M%S")
        backup = BACKUP_DIR / f"coords_backup_{stamp}.csv"
        with backup.open("w", newline="") as f:
            w = csv.writer(f)
            w.writerow(["table", "id", "lat", "lng", "bucket"])
            for r in rows:
                w.writerow(["points_of_interest", r["id"], r["lat"], r["lng"], r["bucket"]])
            for d in dests:
                w.writerow(["destinations", d["id"], d["lat"], d["lng"], "centroid"])
        print(f"[fix] backup -> {backup}")

        ids = lambda b: [r["id"] for r in rows if r["bucket"] == b]  # noqa: E731
        c.execute("update points_of_interest set lat = null, lng = null where id = any(%s)",
                  (ids("not_a_place"),))
        c.execute("update points_of_interest set lat = null, lng = null, attributes = "
                  "coalesce(attributes, '{}'::jsonb) - 'geo_tried' - 'geo_precision' "
                  "where id = any(%s)", (ids("false_match"),))
        c.execute("update points_of_interest set attributes = coalesce(attributes, '{}'::jsonb) "
                  "|| '{\"geo_precision\": \"approximate\"}'::jsonb where id = any(%s)",
                  (ids("approximate"),))
        c.execute("update destinations set lat = null, lng = null where id = any(%s)",
                  ([d["id"] for d in dests],))
        c.commit()
        print("[fix] applied")
    return 0


if __name__ == "__main__":
    sys.exit(main())
