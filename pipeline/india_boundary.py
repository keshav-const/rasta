"""India's official boundary, as state/UT polygons, for "is this point in India, and where?".

The polygons are DataMeet's States/Admin2 layer (scripts/data/README.md, CC BY 4.0), which
follows the Government of India's official map: Jammu & Kashmir and Ladakh include PoK,
Gilgit-Baltistan, Aksai Chin and the Shaksgam valley, so places beyond the LoC/LAC but inside
that boundary count as India. A rectangle can't express this — the old (6–37.6°N, 68–97.5°E)
box also held Lahore, Sylhet, Nepal, Bhutan and part of Tibet.

Used by the geocoders (reject hits outside India) and by scripts/export_state_coverage.py
(assign entities to states). Pure Python, no GIS dependencies.
"""
from __future__ import annotations

import json
import math
from functools import lru_cache
from pathlib import Path

ASSIGN = Path(__file__).resolve().parent.parent / "scripts" / "data" / "india-states-assign.geojson"

# ~16 km. Beaches and islands are often geocoded to open water just off the drawn coast; within
# this distance they snap to the nearest state. Farther out is not India.
FALLBACK_DEG = 0.15
# ~33 km for coasts with no foreign territory within reach, so islets the polygons leave out
# still count (Pitti in Lakshadweep, Netrani off Murudeshwar). Not Tamil Nadu (Sri Lanka's
# Mannar island is ~30 km from Dhanushkodi), the Andamans (Myanmar's Coco Islands), or states
# with land borders, where a wider margin would admit Lahore or Sylhet.
OFFSHORE_WIDE_DEG = 0.3
WIDE_COASTS = frozenset({"Lakshadweep", "Kerala", "Karnataka", "Goa", "Maharashtra",
                         "Andhra Pradesh", "Odisha", "Puducherry"})


def polygons(geom: dict) -> list[list[list[tuple[float, float]]]]:
    """Normalise Polygon/MultiPolygon to a list of polygons, each [outer, *holes]."""
    if geom["type"] == "Polygon":
        return [[[tuple(p) for p in ring] for ring in geom["coordinates"]]]
    if geom["type"] == "MultiPolygon":
        return [[[tuple(p) for p in ring] for ring in poly] for poly in geom["coordinates"]]
    return []


def in_ring(x: float, y: float, ring: list[tuple[float, float]]) -> bool:
    inside = False
    j = len(ring) - 1
    for i in range(len(ring)):
        xi, yi = ring[i]
        xj, yj = ring[j]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
            inside = not inside
        j = i
    return inside


def in_polys(x: float, y: float, polys) -> bool:
    return any(in_ring(x, y, p[0]) and not any(in_ring(x, y, h) for h in p[1:]) for p in polys)


def seg_dist(px, py, ax, ay, bx, by) -> float:
    dx, dy = bx - ax, by - ay
    t = 0.0 if dx == dy == 0 else max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)))
    return math.hypot(px - (ax + t * dx), py - (ay + t * dy))


def edge_dist(x: float, y: float, polys) -> float:
    best = math.inf
    for p in polys:
        for ring in p:
            for (ax, ay), (bx, by) in zip(ring, ring[1:]):
                best = min(best, seg_dist(x, y, ax, ay, bx, by))
    return best


def bbox(polys):
    xs = [pt[0] for p in polys for pt in p[0]]
    ys = [pt[1] for p in polys for pt in p[0]]
    return min(xs), min(ys), max(xs), max(ys)


@lru_cache(maxsize=1)
def states() -> list[tuple[str, list, tuple[float, float, float, float]]]:
    """[(name, polygons, bbox)] for the 36 states/UTs."""
    out = []
    for f in json.loads(ASSIGN.read_text())["features"]:
        polys = polygons(f["geometry"])
        out.append((f["properties"]["ST_NM"], polys, bbox(polys)))
    return out


def locate(lat: float, lon: float) -> tuple[str | None, bool]:
    """(state, snapped): the state/UT containing the point, else the nearest one within its
    offshore margin (snapped=True), else (None, False) — the point is outside India."""
    x, y = float(lon), float(lat)
    for name, polys, (x0, y0, x1, y1) in states():
        if x0 <= x <= x1 and y0 <= y <= y1 and in_polys(x, y, polys):
            return name, False
    near = []
    for name, polys, (x0, y0, x1, y1) in states():
        m = OFFSHORE_WIDE_DEG if name in WIDE_COASTS else FALLBACK_DEG
        if x0 - m <= x <= x1 + m and y0 - m <= y <= y1 + m:
            d = edge_dist(x, y, polys)
            if d <= m:
                near.append((d, name))
    if near:
        return min(near)[1], True
    return None, False


def in_india(lat: float, lon: float) -> bool:
    return locate(lat, lon)[0] is not None
