"""Polite HTTP for every fetcher in the pipeline (Wikipedia, blogs, geocoders).

Why this exists: expansion waves run several worker *processes* at once. Per-process sleeps
multiply with the worker count — wave 1 ran 4 unspaced workers and Wikipedia answered HTTP 429
to 242 of 272 category listings. So the rate limit here is enforced **per host across all
processes on this machine**: a file lock + last-request timestamp per host, so N workers share
one budget per site instead of taking N.

    from pipeline import http
    r = http.get(url, params={...})            # -> requests.Response (raises on final failure)
    data = http.get_json(url, params={...})

Retries 429/502/503/504 and connection errors with exponential backoff + jitter, honouring
Retry-After. Other 4xx are raised immediately (retrying a 404 never helps).
"""
from __future__ import annotations

import fcntl
import os
import random
import re
import tempfile
import time
from pathlib import Path
from urllib.parse import urlparse

import requests

# Minimum seconds between requests to a host, shared by every process on this machine.
# Unknown hosts get DEFAULT_INTERVAL (blogs: be gentle with small sites).
HOST_INTERVALS: dict[str, float] = {
    "en.wikipedia.org": 0.5,
    "en.wikivoyage.org": 0.5,
    "nominatim.openstreetmap.org": 1.1,   # usage policy: absolute max 1 req/s
    "photon.komoot.io": 0.6,
    "us1.locationiq.com": 0.6,
    "api.geoapify.com": 0.3,
}
DEFAULT_INTERVAL = 3.0
RETRY_STATUS = {429, 502, 503, 504}
MAX_RETRIES = 6
MAX_BACKOFF = 90.0

LOCK_DIR = Path(os.environ.get("RASTA_RATE_DIR") or Path(tempfile.gettempdir()) / "rasta-ratelimit")

# Identify the pipeline honestly to APIs (Wikimedia asks bots for a descriptive UA). Blogs get a
# browser UA because many small sites 403 unknown agents; we still rate-limit them hard.
API_UA = "RastaBot/1.0 (travel-culture graph; contact via github.com/keshav-const/rasta)"
BROWSER_UA = ("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
              "(KHTML, like Gecko) Chrome/125.0 Safari/537.36")

_session = requests.Session()


def interval_for(host: str) -> float:
    return HOST_INTERVALS.get(host, DEFAULT_INTERVAL)


def wait_turn(host: str, interval: float | None = None) -> None:
    """Block until this host's shared budget allows one more request, then claim it."""
    gap = interval_for(host) if interval is None else interval
    if gap <= 0:
        return
    LOCK_DIR.mkdir(parents=True, exist_ok=True)
    path = LOCK_DIR / f"{host}.lock"
    with open(path, "a+") as fh:
        fcntl.flock(fh, fcntl.LOCK_EX)          # serialises every process waiting on this host
        try:
            fh.seek(0)
            raw = fh.read().strip()
            last = float(raw) if raw else 0.0
            delay = last + gap - time.time()
            if delay > 0:
                time.sleep(delay)
            fh.seek(0)
            fh.truncate()
            fh.write(f"{time.time():.3f}")
            fh.flush()
        finally:
            fcntl.flock(fh, fcntl.LOCK_UN)


def penalise(host: str, seconds: float) -> None:
    """After a 429, push the host's shared clock forward so *every* worker backs off."""
    LOCK_DIR.mkdir(parents=True, exist_ok=True)
    path = LOCK_DIR / f"{host}.lock"
    with open(path, "a+") as fh:
        fcntl.flock(fh, fcntl.LOCK_EX)
        try:
            fh.seek(0)
            raw = fh.read().strip()
            last = float(raw) if raw else 0.0
            target = max(last, time.time() + seconds - interval_for(host))
            fh.seek(0)
            fh.truncate()
            fh.write(f"{target:.3f}")
            fh.flush()
        finally:
            fcntl.flock(fh, fcntl.LOCK_UN)


SECRET_PARAMS = re.compile(r"([?&](?:key|apikey|api_key|apiKey|token|access_token)=)[^&\s]+", re.I)


def redact(text: str) -> str:
    """Strip API keys from URLs before they reach a log or an exception message."""
    return SECRET_PARAMS.sub(r"\1***", str(text))


def _retry_after(resp: requests.Response | None) -> float | None:
    if resp is None:
        return None
    v = resp.headers.get("Retry-After")
    if v and v.strip().isdigit():
        return float(v)
    return None


def get(url: str, *, params: dict | None = None, headers: dict | None = None, timeout: float = 30,
        browser: bool = False, interval: float | None = None, log_prefix: str = "[http]") -> requests.Response:
    """GET with the shared per-host budget and retry/backoff. Raises requests.HTTPError /
    requests.RequestException once retries are exhausted or on a non-retryable status."""
    host = urlparse(url).netloc
    hdrs = {"User-Agent": BROWSER_UA if browser else API_UA, **(headers or {})}
    backoff = 2.0
    for attempt in range(MAX_RETRIES + 1):
        wait_turn(host, interval)
        try:
            resp = _session.get(url, params=params, headers=hdrs, timeout=timeout)
        except (requests.ConnectionError, requests.Timeout) as e:
            if attempt == MAX_RETRIES:
                raise type(e)(redact(e)) from None
            pause = backoff + random.uniform(0, backoff / 2)
            print(f"{log_prefix} {host}: {type(e).__name__}, retry in {pause:.0f}s "
                  f"({attempt + 1}/{MAX_RETRIES})", flush=True)
            time.sleep(pause)
            backoff = min(backoff * 2, MAX_BACKOFF)
            continue
        if resp.status_code in RETRY_STATUS and attempt < MAX_RETRIES:
            pause = _retry_after(resp) or (backoff + random.uniform(0, backoff / 2))
            pause = min(pause, MAX_BACKOFF)
            if resp.status_code == 429:
                penalise(host, pause)
            print(f"{log_prefix} {host}: HTTP {resp.status_code}, backing off {pause:.0f}s "
                  f"({attempt + 1}/{MAX_RETRIES})", flush=True)
            time.sleep(pause)
            backoff = min(backoff * 2, MAX_BACKOFF)
            continue
        if resp.status_code >= 400:
            # requests' own message embeds the full URL — including ?key=… — so build a redacted one
            raise requests.HTTPError(f"{resp.status_code} {resp.reason} for {redact(resp.url)}", response=resp)
        return resp
    raise RuntimeError("unreachable")


def get_json(url: str, **kw):
    return get(url, **kw).json()
