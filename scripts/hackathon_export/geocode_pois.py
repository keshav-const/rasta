#!/usr/bin/env python3
"""Concurrent, multi-provider geocoding pass for POIs missing coordinates.

Free geocoders each cap throughput (Nominatim 1 req/s, Photon "be polite"), so you
can't parallelise ONE service without getting IP-banned. Instead we run SEVERAL
providers CONCURRENTLY — one worker thread each, every worker throttled to its own
provider's limit — so combined throughput ≈ the sum of all providers' rates.

Providers (a provider is used only if enabled / its key is set):
  - Photon      (keyless)           photon.komoot.io
  - Nominatim   (keyless)           nominatim.openstreetmap.org
  - LocationIQ  (LOCATIONIQ_API_KEY)  5k/day, ~2 req/s — good India coverage
  - Geoapify    (GEOAPIFY_API_KEY)    3k/day, fast
  - Wikipedia   (keyless)           article coordinates, via search; the hit's title must
                                    match the place's name (see _title_matches)

Work is distributed across providers; each miss is retried on every provider it hasn't
tried yet (earlier runs stopped after two of them, so a place OSM knows could be marked
failed without Nominatim ever being asked). Whatever still fails is marked
(attributes.geo_tried) so it's never retried on later runs. Every hit must fall inside India's
official boundary (pipeline/india_boundary.py: the state polygons, PoK and Aksai Chin included,
plus ~16 km offshore). A bounding box let same-name places in Lahore, Sylhet, Tibet and Myanmar
through — Mundgod's Ganden Monastery was placed at the original one near Lhasa.

Why Wikipedia: our places come mostly from Wikipedia articles, and many notable temples,
caves and memorials aren't in OSM under the name the article uses (Rajiv Lochan Temple,
Kohima War Cemetery) while their article carries coordinates. Search returns related pages
too (Rajim, Battle of Kohima), so a hit counts only if its title is the place's name.

Destination anchoring (scripts/geocode_destinations.py): when the entity's destination has an
anchor (lat/lng + radius in stats.geo), every provider is asked to search INSIDE that area
(Nominatim/LocationIQ viewbox+bounded, Photon bbox, Geoapify circle) and any hit farther than
the radius is rejected. Without it the first India-wide hit for an ambiguous name won —
Kutch's Wild Ass Sanctuary was placed in Karnataka. All HTTP goes through pipeline.http (one
budget per provider host, shared across processes, backoff on 429).

Usage:
  python scripts/hackathon_export/geocode_pois.py                 # new places only
  python scripts/hackathon_export/geocode_pois.py --retry-failed  # also re-try
                                                                   # previously-marked
                                                                   # failures (do this
                                                                   # once after adding keys)
"""
from __future__ import annotations

import argparse
import math
import re
import socket
import sys
import threading
import time
from urllib.parse import urlparse

socket.setdefaulttimeout(10)  # fast-fail on a stalled read

sys.path.insert(0, "/Users/admin/Downloads/ts")
from pipeline import config, db, http  # noqa: E402
from pipeline.india_boundary import in_india as _in_india  # noqa: E402,F401
from pipeline.normalize import normalize, similarity  # noqa: E402


def _clean(name: str) -> str:
    n = re.sub(r"\([^)]*\)", "", name)
    n = re.split(r"\s+&\s+|\s+and\s+|,\s*", n)[0]
    return n.strip(" -–—") or name


def km(lat1, lon1, lat2, lon2) -> float:
    r = math.radians
    h = math.sin(r(lat2 - lat1) / 2) ** 2 + math.cos(r(lat1)) * math.cos(r(lat2)) * math.sin(r(lon2 - lon1) / 2) ** 2
    return 2 * 6371 * math.asin(min(1.0, math.sqrt(h)))


def _box(anchor) -> tuple[float, float, float, float]:
    """(min_lon, min_lat, max_lon, max_lat) around an anchor (lat, lng, radius_km)."""
    lat, lng, r = anchor
    dlat = r / 111.0
    dlon = r / (111.0 * max(0.2, math.cos(math.radians(lat))))
    return lng - dlon, lat - dlat, lng + dlon, lat + dlat


# Circuit breaker. A startup probe isn't enough: Photon answered it, then dropped every
# connection, and LocationIQ hit its daily quota mid-run — each failed query burned ~3 minutes
# of pipeline.http retries, stalling that worker for hours. After BREAKER_FAILS failures in a
# row (retries already exhausted each time) a host is off for the rest of the run.
BREAKER_FAILS = 3
_fails: dict[str, int] = {}
_down: set[str] = set()


def _get(url: str, params: dict):
    host = urlparse(url).netloc
    if host in _down:
        return None
    try:
        d = http.get_json(url, params=params, timeout=12, log_prefix="[geocode]")
    except Exception:  # noqa: BLE001 — a provider miss is just a miss
        _fails[host] = _fails.get(host, 0) + 1
        if _fails[host] >= BREAKER_FAILS and host not in _down:
            _down.add(host)
            print(f"[geocode] {host}: {BREAKER_FAILS} failures in a row - off for this run", flush=True)
        return None
    _fails[host] = 0
    return d


# A result of these kinds is an area, not the place we asked for. When a temple isn't in OSM,
# "Harni Mahadev Temple, Bhilwara, India" falls back to the town, and the temple was saved at
# Bhilwara's centre (as was every other unknown Bhilwara place: 43% of the map sat in stacks).
_AREA_KINDS = {"city", "town", "county", "district", "state_district", "state", "country",
               "postcode", "region", "province", "municipality", "borough", "city_district"}
_last_city = threading.local()  # the city of the query in flight, set by Provider.locate


def _is_area(kind: str | None, rname: str | None) -> bool:
    """True when the result is an administrative area, or is the search's own city."""
    if (kind or "").lower() in _AREA_KINDS:
        return True
    city = getattr(_last_city, "name", "") or ""
    return bool(rname and city and similarity(normalize(rname), normalize(city)) >= 0.85)


def _name_ok(rname: str | None) -> bool:
    """Without a destination anchor a search is India-wide, so the result must carry the
    place's own name (else the first same-word hit anywhere in India wins)."""
    want = getattr(_last_city, "poi", "") or ""
    if getattr(_last_city, "anchored", True):
        return True
    return bool(rname and want and similarity(normalize(rname), normalize(_clean(want))) >= 0.6)


def _ok(lat: float, lon: float, anchor) -> bool:
    if not _in_india(lat, lon):
        return False
    return anchor is None or km(anchor[0], anchor[1], lat, lon) <= anchor[2]


# --- providers: each takes (query, key, anchor) and returns (lat, lon) inside the anchor area ---
def _photon(q: str, key: str = "", anchor=None) -> tuple[float, float] | None:
    params = {"q": q, "limit": 1, "lang": "en"}
    if anchor:
        params["bbox"] = ",".join(f"{v:.4f}" for v in _box(anchor))
    d = _get("https://photon.komoot.io/api/", params)
    feats = d.get("features") if isinstance(d, dict) else None
    if feats:
        pr = feats[0].get("properties") or {}
        if _is_area(pr.get("type"), pr.get("name")) or not _name_ok(pr.get("name")):
            return None
        lon, lat = feats[0]["geometry"]["coordinates"]
        if _ok(lat, lon, anchor):
            return float(lat), float(lon)
    return None


def _nominatim_like(base: str, q: str, key: str, anchor) -> tuple[float, float] | None:
    params = {"q": q, "format": "json", "limit": 1}
    if key:
        params["key"] = key
    if anchor:
        # The viewbox bounds the search, so no country filter: OSM files PoK and Gilgit-Baltistan
        # under Pakistan and Aksai Chin under China, which India's official map (and _ok) includes.
        x0, y0, x1, y1 = _box(anchor)
        params.update(viewbox=f"{x0:.4f},{y1:.4f},{x1:.4f},{y0:.4f}", bounded=1)
    else:
        params["countrycodes"] = "in"
    d = _get(base, params)
    if isinstance(d, list) and d:
        r = d[0]
        rname = r.get("name") or (r.get("display_name") or "").split(",")[0]
        if r.get("class") == "boundary" or _is_area(r.get("addresstype") or r.get("type"), rname) \
                or not _name_ok(rname):
            return None
        lat, lon = float(r["lat"]), float(r["lon"])
        if _ok(lat, lon, anchor):
            return lat, lon
    return None


def _nominatim(q: str, key: str = "", anchor=None):
    return _nominatim_like("https://nominatim.openstreetmap.org/search", q, "", anchor)


def _locationiq(q: str, key: str, anchor=None):
    return _nominatim_like("https://us1.locationiq.com/v1/search", q, key, anchor)


def _geoapify(q: str, key: str, anchor=None) -> tuple[float, float] | None:
    params = {"text": q, "apiKey": key, "limit": 1, "filter": "countrycode:in"}
    if anchor:
        params["filter"] = f"circle:{anchor[1]:.4f},{anchor[0]:.4f},{int(anchor[2] * 1000)}"
    d = _get("https://api.geoapify.com/v1/geocode/search", params)
    feats = d.get("features") if isinstance(d, dict) else None
    if feats:
        pr = feats[0].get("properties") or {}
        if _is_area(pr.get("result_type"), pr.get("name")) or not _name_ok(pr.get("name")):
            return None
        lon, lat = feats[0]["geometry"]["coordinates"]
        if _ok(lat, lon, anchor):
            return float(lat), float(lon)
    return None


_NOT_A_PLACE = re.compile(r"^(list|battle|history|culture|tourism|architecture|geography) (of|in)\b", re.I)


def _title_matches(name: str, title: str, city: str) -> bool:
    """Is this Wikipedia article ABOUT the place, not just related to it?
    Near-identical names pass (Khanqah-e-Moula ~ Khanqah-e-Mu'alla); so does a title whose words
    are all in the name and cover at least half of it (Kohima Second World War Cemetery ->
    Kohima War Cemetery). The destination's own article (Rajim) and list/battle/history pages never do."""
    if _NOT_A_PLACE.match(title):
        return False
    n = normalize(name)
    t = normalize(re.sub(r"\s*\([^)]*\)$", "", title))  # "Sun Temple (Konark)" -> "sun temple"
    c = normalize(city or "")
    if not n or not t or t == c or set(t.split()) <= set(c.split()):
        return False
    # Spelling variants of transliterated names (Moula / Mu'alla). Short names need to be closer:
    # "Ram Temple" and "Rama Temple" can be two different shrines in one town.
    ns, ts = n.replace(" ", ""), t.replace(" ", "")
    if similarity(ns, ts) >= (0.75 if min(len(ns), len(ts)) >= 12 else 0.93):
        return True
    nt, tt = set(n.split()), set(t.split())
    return len(tt) >= 2 and tt <= nt and len(tt) / len(nt) >= 0.5


def _wikipedia(name: str, city: str, anchor=None) -> tuple[float, float] | None:
    d = _get("https://en.wikipedia.org/w/api.php", {
        "action": "query", "format": "json", "generator": "search", "gsrlimit": 5,
        "gsrsearch": f"{name} {city}", "prop": "coordinates", "colimit": "max"})
    pages = sorted(((d or {}).get("query") or {}).get("pages", {}).values(), key=lambda p: p.get("index", 99))
    for pg in pages:
        co = (pg.get("coordinates") or [None])[0]
        if co and _title_matches(name, pg.get("title", ""), city) and _ok(co["lat"], co["lon"], anchor):
            return float(co["lat"]), float(co["lon"])
    return None


_HOSTS = {"photon": "photon.komoot.io", "nominatim": "nominatim.openstreetmap.org",
          "locationiq": "us1.locationiq.com", "geoapify": "api.geoapify.com",
          "wikipedia": "en.wikipedia.org"}


class Provider:
    def __init__(self, name, fn, interval, key=""):
        self.name, self.fn, self.interval, self.key = name, fn, interval, key

    @property
    def down(self) -> bool:
        return _HOSTS.get(self.name) in _down

    def locate(self, name: str, city: str, anchor=None) -> tuple[float, float] | None:
        _last_city.name, _last_city.poi, _last_city.anchored = city, name, anchor is not None
        if self.name == "wikipedia":  # one search; the title check needs name and city apart
            return _wikipedia(name, city, anchor)
        clean = _clean(name)
        queries = [f"{name}, {city}, India"]
        if clean.lower() != name.lower():
            queries.append(f"{clean}, {city}, India")
        if anchor:  # inside a bounded box the bare name is safe — and finds more
            queries.append(clean)
        for q in queries:
            hit = self.fn(q, self.key, anchor)  # pacing: pipeline.http's shared per-host budget
            if hit:
                return hit
        return None


def _reachable(url: str) -> bool:
    """One quick probe so an unreachable provider is skipped instead of eating six backoffs per
    query (Photon refused connections for a whole night, stalling that worker for hours)."""
    import requests
    try:
        requests.get(url, timeout=8, headers={"User-Agent": http.API_UA})
        return True
    except requests.RequestException:
        return False


def build_providers() -> list[Provider]:
    provs = []
    if _reachable("https://photon.komoot.io/api/?q=Delhi&limit=1"):
        provs.append(Provider("photon", _photon, 0.6))
    else:
        print("[geocode] photon unreachable - skipping it this run")
    provs.append(Provider("nominatim", _nominatim, 1.1))
    liq = config.get("LOCATIONIQ_API_KEY")
    if liq:
        provs.append(Provider("locationiq", _locationiq, 0.6, liq))
    geo = config.get("GEOAPIFY_API_KEY")
    if geo:
        provs.append(Provider("geoapify", _geoapify, 0.3, geo))
    provs.append(Provider("wikipedia", None, 0.5))
    return provs


def _write_hit(poi_id, lat, lng, approximate=False):
    """A hit on the destination's own centre is the town, not the place: keep the point (the
    map's density stays honest) but flag it attributes.geo_precision = 'approximate'."""
    with db.connect() as c:
        if approximate:
            c.execute("update points_of_interest set lat=%s, lng=%s, attributes = coalesce(attributes,"
                      "'{}'::jsonb) || '{\"geo_precision\": \"approximate\"}'::jsonb where id=%s",
                      (lat, lng, poi_id))
        else:
            c.execute("update points_of_interest set lat=%s, lng=%s, attributes = coalesce(attributes,"
                      "'{}'::jsonb) - 'geo_precision' where id=%s", (lat, lng, poi_id))
        c.commit()


def _on_centre(poi: dict, lat: float, lng: float) -> bool:
    return poi.get("d_lat") is not None and km(poi["d_lat"], poi["d_lng"], lat, lng) < 0.4


def _mark_tried(poi_id, key="geo_tried"):
    with db.connect() as c:
        c.execute("update points_of_interest set attributes = "
                  "coalesce(attributes,'{}'::jsonb) || jsonb_build_object(%s::text, now()::text) "
                  "where id=%s", (key, poi_id))
        c.commit()


def run_round(providers: list[Provider], pois: list[dict]) -> list[dict]:
    """Give each poi to a provider it hasn't tried yet (spreading the load), run one thread per
    provider in parallel. Returns the misses. Each worker writes its own hits."""
    buckets: list[list[dict]] = [[] for _ in providers]
    exhausted: list[dict] = []  # every provider already asked: stays a miss
    for i, p in enumerate(pois):
        tried = p.setdefault("tried", set())
        order = [(i + k) % len(providers) for k in range(len(providers))]
        free = [j for j in order if providers[j].name not in tried and not providers[j].down]
        if free:
            j = min(free, key=lambda j: len(buckets[j]))
            tried.add(providers[j].name)
            buckets[j].append(p)
        else:
            exhausted.append(p)
    misses: list[dict] = exhausted
    lock = threading.Lock()

    def worker(prov: Provider, slice_: list[dict]):
        for poi in slice_:
            if prov.down:  # breaker tripped mid-slice: hand the rest to the other providers
                poi["tried"].discard(prov.name)
                with lock:
                    misses.append(poi)
                continue
            hit = prov.locate(poi["name"], poi["city_name"] or poi["city"], poi["anchor"])
            if hit and poi.get("approx") and _on_centre(poi, *hit):
                hit = None  # re-geocoding an approximate point: the centre again is no upgrade
            if hit:
                _write_hit(poi["id"], hit[0], hit[1], approximate=_on_centre(poi, *hit))
            else:
                with lock:
                    misses.append(poi)

    threads = [threading.Thread(target=worker, args=(pr, bk)) for pr, bk in zip(providers, buckets)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    return misses


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--retry-failed", action="store_true",
                    help="also re-attempt places previously marked geo_tried")
    ap.add_argument("--approximate", action="store_true",
                    help="re-geocode points flagged geo_precision=approximate (city-level) instead "
                         "of places with no coordinates; a miss keeps the approximate point")
    args = ap.parse_args()

    # One geocoder at a time: every wave's consolidation launches one, and two copies walk the
    # same rows (twice the provider calls for nothing). The OS drops the lock if we crash.
    import fcntl
    import os
    lock_path = os.path.join(http.LOCK_DIR, "geocode_pois.lock")
    os.makedirs(http.LOCK_DIR, exist_ok=True)
    lock = open(lock_path, "w")
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        print("[geocode] another geocode_pois.py is already running - skipping (it covers these rows)")
        return 0

    providers = build_providers()
    print(f"[geocode] providers: {', '.join(p.name for p in providers)}")

    tried_key = "geo_precise_tried" if args.approximate else "geo_tried"
    where_tried = "" if args.retry_failed else f"and (p.attributes ->> '{tried_key}') is null"
    which = ("p.lat is not null and p.attributes ->> 'geo_precision' = 'approximate'"
             if args.approximate else "p.lat is null")
    with db.connect() as c:
        pois = [dict(r) for r in c.execute(
            f"""select p.id, p.name, d.slug as city, d.name as city_name, d.lat as d_lat, d.lng as d_lng,
                       (d.stats -> 'geo' ->> 'radius_km')::float as d_radius
                from points_of_interest p join destinations d on d.id = p.destination_id
                where p.is_active = true and {which}
                  and p.entity_type in ('poi', 'activity') {where_tried}
                order by p.recommendation_score desc nulls last"""
        ).fetchall()]
    for p in pois:
        p["approx"] = args.approximate
        p["anchor"] = (p["d_lat"], p["d_lng"], p["d_radius"]) if p["d_lat"] is not None and p["d_radius"] else None
    print(f"[geocode] {len(pois)} POIs need coordinates "
          f"({sum(1 for p in pois if p['anchor'])} with a destination anchor)")
    if not pois:
        return 0

    t0 = time.time()
    misses = run_round(providers, pois)
    print(f"[geocode] round 1: {len(pois) - len(misses)}/{len(pois)} located")

    # Later rounds: every miss goes to a provider it hasn't tried, until all have been asked.
    for rnd in range(2, len(providers) + 1):
        if not misses:
            break
        still = run_round(providers, misses)
        print(f"[geocode] round {rnd}: {len(misses) - len(still)}/{len(misses)} more located")
        misses = still

    for poi in misses:
        _mark_tried(poi["id"], tried_key)

    located = len(pois) - len(misses)
    print(f"[geocode] DONE: {located}/{len(pois)} located, {len(misses)} marked tried "
          f"in {time.time()-t0:.0f}s")
    return 0


if __name__ == "__main__":
    sys.exit(main())
