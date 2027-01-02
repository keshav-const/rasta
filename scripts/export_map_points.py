#!/usr/bin/env python3
"""Export a compact map-points snapshot for the website's India heat/density map.

The public API caps `/v1/places` at 100 rows/page, so an India-wide map of every geocoded
entity can't be assembled at page-load (12k+ POIs = 120+ requests). Instead we snapshot just
the coordinates + the few fields the map needs into a small static JSON the client loads once
and renders/filters entirely in the browser. Regenerate this whenever the graph grows:

    python scripts/export_map_points.py

Writes web/public/data/poi-points.json. Only active, geocoded places (entity_type poi or
activity) are included: dishes, festivals and crafts belong to a city, not a point. A point the
geocoder could only place at its city's centre carries "ap": 1 (attributes.geo_precision =
'approximate'; see scripts/fix_stacked_coords.py) and the map draws it as a hollow ring.

Also writes web/data/hero-atlas.json: the homepage hero's halftone map. India (the official
boundary, pipeline/india_boundary.py) is cut into a regular grid; each cell carries how many
entities fall in it and how many of those have 2+ sources. The page draws one dot per cell, so
the hero picture *is* the graph's coverage, and it is small enough (~50 KB) to import.
"""
from __future__ import annotations

import datetime as dt
import json
import sys
from pathlib import Path

sys.path.insert(0, "/Users/admin/Downloads/ts")

from pipeline import db  # noqa: E402
from pipeline.india_boundary import locate  # noqa: E402

OUT = Path("/Users/admin/Downloads/ts/web/public/data/poi-points.json")
ATLAS_OUT = Path("/Users/admin/Downloads/ts/web/data/hero-atlas.json")
ATLAS_SVG = Path("/Users/admin/Downloads/ts/web/public/hero-atlas.svg")

# Hero atlas grid: 0.32 degree cells over India's extent. Columns are squeezed by cos(22.5 deg)
# (the client applies the same factor) so the country isn't stretched east-west.
ATLAS_STEP = 0.32
ATLAS_LNG0, ATLAS_LNG1 = 68.0, 97.6
ATLAS_LAT0, ATLAS_LAT1 = 6.6, 37.2


def build_atlas(points: list[dict]) -> dict:
    """Grid cells [col, row, entities, corroborated]; row 0 is the northern edge. A cell is drawn
    when its centre lies inside India's boundary (an empty cell still gets a faint dot, so the
    country's outline reads) or when it holds entities (islands smaller than a cell)."""
    cols = int((ATLAS_LNG1 - ATLAS_LNG0) / ATLAS_STEP) + 1
    rows = int((ATLAS_LAT1 - ATLAS_LAT0) / ATLAS_STEP) + 1
    counts: dict[tuple[int, int], list[int]] = {}
    for p in points:
        c = int((p["lo"] - ATLAS_LNG0) / ATLAS_STEP)
        r = int((ATLAS_LAT1 - p["la"]) / ATLAS_STEP)
        if 0 <= c < cols and 0 <= r < rows:
            cell = counts.setdefault((c, r), [0, 0])
            cell[0] += 1
            cell[1] += p["src"] >= 2
    cells = []
    for r in range(rows):
        lat = ATLAS_LAT1 - (r + 0.5) * ATLAS_STEP
        for c in range(cols):
            lng = ATLAS_LNG0 + (c + 0.5) * ATLAS_STEP
            n, corr = counts.get((c, r), (0, 0))
            state, snapped = locate(lat, lng)
            if n or (state and not snapped):
                cells.append([c, r, n, corr])
    return {
        "step": ATLAS_STEP, "lng0": ATLAS_LNG0, "lat1": ATLAS_LAT1,
        "cols": cols, "rows": rows, "entities": len(points), "cells": cells,
    }


def write_atlas_svg(atlas: dict) -> None:
    """Pre-render the hero halftone to one static SVG (served from public/, cached by the CDN).
    Drawing ~3,000 <circle>s inline made the homepage HTML 1.15 MB, because React also repeats
    them in its payload. Geometry mirrors web/app/_components/HeroAtlas.tsx (UNIT, KX)."""
    import math
    unit = 10
    kx = math.cos(math.radians(22.5))
    w, h = atlas["cols"] * unit * kx, atlas["rows"] * unit
    waves: dict[int, list[str]] = {}
    for c, r, n, corr in atlas["cells"]:
        x, y = (c + 0.5) * unit * kx, (r + 0.5) * unit
        hot = corr >= 3
        rad = 1.1 if n == 0 else min(1.7 + math.log2(n + 1) * 0.42, 4.6)
        op = 0.14 if n == 0 else (min(0.6 + corr * 0.03, 1) if hot else 0.3 + min(n, 12) * 0.04)
        cls = ("h" if hot else "i") + f" o{round(op * 20)}"
        wave = ((r * 14 + c * 4) % 1400) // 100  # staggered reveal, in 100 ms steps
        waves.setdefault(wave, []).append(f'<circle cx="{x:.1f}" cy="{y:.0f}" r="{rad:.2f}" class="{cls}"/>')
    css = ["circle{transform-box:fill-box;transform-origin:center;"
           "animation:d 700ms cubic-bezier(.2,.8,.2,1) both}",
           "@keyframes d{from{opacity:0;transform:scale(.2)}to{opacity:1;transform:scale(1)}}",
           "@media (prefers-reduced-motion:reduce){circle{animation:none}}",
           ".h{fill:#ea4e1b}.i{fill:#17140f}"]
    css += [f".o{k}{{fill-opacity:{k / 20:.2f}}}" for k in range(1, 21)]
    css += [f".w{k} circle{{animation-delay:{k * 100}ms}}" for k in sorted(waves)]
    body = "".join(f'<g class="w{k}">{"".join(v)}</g>' for k, v in sorted(waves.items()))
    ATLAS_SVG.write_text(
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w:.1f} {h}">'
        f'<style>{"".join(css)}</style>{body}</svg>', encoding="utf-8")
    print(f"[map] hero atlas svg -> {ATLAS_SVG} ({ATLAS_SVG.stat().st_size / 1024:.0f} KB)")


def main() -> None:
    with db.connect() as c:
        cur = c.cursor()
        cur.execute(
            """
            select p.name, p.slug, d.slug as destination, p.entity_type, p.poi_category,
                   p.lat, p.lng, p.recommendation_score as score,
                   (p.attributes ->> 'geo_precision') = 'approximate' as approx,
                   (select count(*) from entity_evidence ee where ee.entity_id = p.id) as sources
            from points_of_interest p
            join destinations d on d.id = p.destination_id
            where p.is_active = true and p.lat is not null and p.lng is not null
              and p.entity_type in ('poi', 'activity')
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
        pt = {
            "n": r["name"],
            "s": r["slug"],
            "c": r["destination"],
            "t": et,
            "k": r["poi_category"],
            "la": la,
            "lo": lo,
            "src": int(r["sources"] or 0),
            "sc": round(float(r["score"]), 3) if r["score"] is not None else 0,
        }
        if r["approx"]:
            pt["ap"] = 1  # city-level point: drawn as a hollow ring, labelled approximate
        points.append(pt)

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

    atlas = build_atlas(points)
    atlas["generated_at"] = payload["generated_at"]
    ATLAS_OUT.write_text(json.dumps(atlas, separators=(",", ":")), encoding="utf-8")
    write_atlas_svg(atlas)
    print(f"[map] hero atlas: {len(atlas['cells'])} cells -> {ATLAS_OUT} ({ATLAS_OUT.stat().st_size / 1024:.0f} KB)")


if __name__ == "__main__":
    main()
