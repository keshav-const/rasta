#!/usr/bin/env python3
"""Anchor every destination to a point + radius, so entity geocodes can be sanity-checked.

Destinations had no coordinates (2 of 1,380), so the POI geocoder accepted the first hit
*anywhere in India* for "<name>, <city>, India" — Kutch's Wild Ass Sanctuary landed in
Karnataka, Sadiya's Tamreswari Temple near Kanyakumari, a Bir hotel in the Andaman Sea.

For each destination: ask Nominatim-compatible geocoders for up to 5 candidates for
"<name>, India"; each candidate gets a radius from its own bounding box (a town ~40 km, a
district or state far more). Ambiguous names ("Bir": Himachal vs Haryana) are settled by the
destination's OWN geocoded entities voting — the candidate whose radius holds the most of them
wins; with no votes, the geocoder's top-ranked candidate wins.

Writes destinations.lat/lng and stats.geo = {radius_km, votes, candidates, display, provider,
anchored_at} (other stats keys preserved). No schema change.

    PYTHONPATH=. python scripts/geocode_destinations.py [--all] [--limit N] [--dry-run]
"""
from __future__ import annotations

import argparse
import json
import math
import sys
import threading
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from pipeline import config, db, http  # noqa: E402
from pipeline.india_boundary import in_india  # noqa: E402

MIN_RADIUS_KM, MAX_RADIUS_KM, PAD_KM = 40.0, 450.0, 25.0


def km(lat1, lon1, lat2, lon2) -> float:
    r = math.radians
    h = math.sin(r(lat2 - lat1) / 2) ** 2 + math.cos(r(lat1)) * math.cos(r(lat2)) * math.sin(r(lon2 - lon1) / 2) ** 2
    return 2 * 6371 * math.asin(min(1.0, math.sqrt(h)))


def radius_from_bbox(bb: list) -> float:
    """Half the bbox diagonal + padding, clamped. bb = [south, north, west, east] (Nominatim)."""
    try:
        s, n, w, e = (float(x) for x in bb)
    except (TypeError, ValueError):
        return MIN_RADIUS_KM
    half = km(s, w, n, e) / 2
    return max(MIN_RADIUS_KM, min(MAX_RADIUS_KM, half + PAD_KM))


def candidates(base: str, key: str, name: str) -> list[dict]:
    params = {"q": f"{name}, India", "format": "json", "limit": 5, "countrycodes": "in"}
    if key:
        params["key"] = key
    try:
        rows = http.get_json(base, params=params, timeout=20, log_prefix="[dest]")
    except Exception as e:  # noqa: BLE001
        print(f"[dest] {name!r}: lookup failed: {e}", flush=True)
        return []
    out = []
    for r in rows if isinstance(rows, list) else []:
        lat, lon = float(r["lat"]), float(r["lon"])
        if in_india(lat, lon):  # official boundary, not a bounding box (pipeline/india_boundary.py)
            out.append({"lat": lat, "lng": lon, "radius_km": round(radius_from_bbox(r.get("boundingbox")), 1),
                        "display": (r.get("display_name") or "")[:120], "kind": f"{r.get('class')}/{r.get('type')}"})
    return out


def choose(cands: list[dict], pts: list[tuple[float, float]]) -> dict | None:
    best, best_votes = None, -1
    for i, c in enumerate(cands):  # geocoder rank order: ties keep the earlier (more important) one
        votes = sum(1 for la, lo in pts if km(c["lat"], c["lng"], la, lo) <= c["radius_km"])
        if votes > best_votes:
            best, best_votes = {**c, "votes": votes, "rank": i}, votes
    return best


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--all", action="store_true", help="re-anchor destinations that already have lat/lng")
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()

    providers = [("nominatim", "https://nominatim.openstreetmap.org/search", "")]
    liq = config.get("LOCATIONIQ_API_KEY")
    if liq:
        providers.append(("locationiq", "https://us1.locationiq.com/v1/search", liq))

    with db.connect() as c:
        dests = [dict(r) for r in c.execute(
            "select id, slug, name, type from destinations "
            + ("" if args.all else "where lat is null ") + "order by total_pois desc nulls last").fetchall()]
        pts = defaultdict(list)
        for r in c.execute("select destination_id, lat, lng from points_of_interest "
                           "where is_active and lat is not null").fetchall():
            pts[r["destination_id"]].append((r["lat"], r["lng"]))
    if args.limit:
        dests = dests[: args.limit]
    print(f"[dest] anchoring {len(dests)} destinations via {', '.join(p[0] for p in providers)}", flush=True)

    lock = threading.Lock()
    done = {"ok": 0, "miss": 0}

    def work(provider, chunk):
        pname, base, key = provider
        for d in chunk:
            cands = candidates(base, key, d["name"])
            pick = choose(cands, pts[d["id"]])
            with lock:
                if not pick:
                    done["miss"] += 1
                    print(f"[dest] MISS {d['slug']}", flush=True)
                    continue
                done["ok"] += 1
                n = done["ok"] + done["miss"]
                if n % 50 == 0 or pick["rank"] > 0:
                    note = f" (picked candidate #{pick['rank'] + 1} by {pick['votes']} entity votes)" if pick["rank"] else ""
                    print(f"[dest] {n}/{len(dests)} {d['slug']} -> {pick['display'][:60]!r} r={pick['radius_km']}km{note}", flush=True)
            if args.dry_run:
                continue
            geo = {k: pick[k] for k in ("radius_km", "votes", "display", "kind", "rank")}
            geo.update(provider=pname, candidates=len(cands), anchored_at=__import__("datetime").datetime.utcnow().isoformat())
            with db.connect() as c:
                c.execute("update destinations set lat=%s, lng=%s, "
                          "stats = coalesce(stats,'{}'::jsonb) || jsonb_build_object('geo', %s::jsonb) where id=%s",
                          (pick["lat"], pick["lng"], json.dumps(geo), d["id"]))
                c.commit()

    chunks = [dests[i::len(providers)] for i in range(len(providers))]
    threads = [threading.Thread(target=work, args=(p, ch)) for p, ch in zip(providers, chunks)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    print(f"[dest] DONE: {done['ok']} anchored, {done['miss']} not found", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
