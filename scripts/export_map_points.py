#!/usr/bin/env python3
"""Export a compact map-points snapshot for the website's India heat/density map.

The public API caps `/v1/places` at 100 rows/page, so an India-wide map of every geocoded
entity can't be assembled at page-load (12k+ POIs = 120+ requests). Instead we snapshot just
the coordinates + the few fields the map needs into a small static JSON the client loads once
and renders/filters entirely in the browser. Regenerate this whenever the graph grows:

    python scripts/export_map_points.py

Writes web/public/data/poi-points.json. Only active, geocoded entities are included.
"""
from __future__ import annotations

import datetime as dt
import json
import sys
from pathlib import Path

sys.path.insert(0, "/Users/admin/Downloads/ts")

from pipeline import db  # noqa: E402

OUT = Path("/Users/admin/Downloads/ts/web/public/data/poi-points.json")


def main() -> None:
    with db.connect() as c:
        cur = c.cursor()
        cur.execute(
            """
            select p.name, p.slug, d.slug as destination, p.entity_type, p.poi_category,
                   p.lat, p.lng, p.recommendation_score as score,
                   (select count(*) from entity_evidence ee where ee.entity_id = p.id) as sources
            from points_of_interest p
            join destinations d on d.id = p.destination_id
            where p.is_active = true and p.lat is not null and p.lng is not null
            order by p.recommendation_score desc nulls last
            """
        )
        rows = [dict(r) for r in cur.fetchall()]

    points = []
    lats, lngs = [], []
    by_type: dict[str, int] = {}
    for r in rows:
        la = round(float(r["lat"]), 4)
        lo = round(float(r["lng"]), 4)
        lats.append(la)
        lngs.append(lo)
        et = r["entity_type"] or "poi"
        by_type[et] = by_type.get(et, 0) + 1
        points.append({
            "n": r["name"],
            "s": r["slug"],
            "c": r["destination"],
            "t": et,
            "k": r["poi_category"],
            "la": la,
            "lo": lo,
            "src": int(r["sources"] or 0),
            "sc": round(float(r["score"]), 3) if r["score"] is not None else 0,
        })

    bounds = (
        {"minLat": min(lats), "maxLat": max(lats), "minLng": min(lngs), "maxLng": max(lngs)}
        if lats
        else None
    )
    payload = {
        "generated_at": dt.datetime.now(dt.timezone.utc).isoformat(),
        "count": len(points),
        "bounds": bounds,
        "by_type": dict(sorted(by_type.items(), key=lambda x: -x[1])),
        "points": points,
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    size_kb = OUT.stat().st_size / 1024
    print(f"[map] wrote {len(points)} points -> {OUT} ({size_kb:.0f} KB)")
    print(f"[map] by type: {payload['by_type']}")


if __name__ == "__main__":
    main()
