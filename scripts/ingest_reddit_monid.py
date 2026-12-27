"""Reddit via Monid — stage India travel threads for Claude Code extraction.

Reddit never granted us an API app, so we read public threads through Monid
(https://monid.ai), a pay-per-call gateway in front of third-party Reddit data providers. We
use Litescrape's two endpoints (both PER_CALL, $0.00015 at the time of writing; Monid shows
the live price in every run response and this script prints the running total):

    /reddit/search  -- q, sort, time, limit   (Reddit search syntax: subreddit:X works)
    /reddit/post    -- url, limit<=100        (post + up to 100 comments, plain `text` field)

What we store mirrors the blog/podcast adapters: one `sources` row per thread
(platform="reddit", video_id="reddit_<post id>", url = the thread permalink, creator =
"r/<subreddit>", popularity = post score) left at status `transcript_fetched`. The "transcript"
is the post plus its top comments, each prefixed with its score so the extractor can weigh
consensus. Usernames are dropped. Then:

    PYTHONPATH=.:scripts python scripts/claude_extract.py prepare --pending reddit --out <dir>
    (Claude Code subagents) -> claude_extract.py load -> resolve -> score -> geocode

Usage:
    python scripts/ingest_reddit_monid.py --top-destinations 30 --per-dest 3
    python scripts/ingest_reddit_monid.py --dest Hampi --dest "Ziro" --dry-run

Needs MONID_API_KEY in .env. Never prints the key.
"""
from __future__ import annotations

import argparse
import datetime as dt
import os
import re
import sys
import time
from pathlib import Path

import requests

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from pipeline import config, db  # noqa: E402,F401  (config loads .env)
from pipeline.ingest import ingest_text_source  # noqa: E402

API = "https://api.monid.ai/v1/run"
PROVIDER = "litescrape"
# Travel communities only: r/india and city subs are dominated by news/politics.
SUBREDDITS = ["IndiaTravel", "SoloTravel_India", "travelindia", "IndianTravel"]
MIN_COMMENTS = 8
MIN_CHARS = 800
MAX_CHARS = 16000
SKIP_AUTHORS = {"/u/AutoModerator", "/u/[deleted]", "[deleted]"}

_spent = 0.0
_calls = 0


def _run(endpoint: str, params: dict) -> dict:
    """One billed Monid call; returns the provider output. Retries once on 5xx/timeout."""
    global _spent, _calls
    key = os.environ.get("MONID_API_KEY")
    if not key:
        sys.exit("MONID_API_KEY missing from .env")
    body = {"provider": PROVIDER, "endpoint": endpoint, "input": {"queryParams": params}}
    for attempt in (1, 2):
        r = requests.post(API, json=body, timeout=70,
                          headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json"})
        if r.status_code == 402:
            sys.exit("[monid] wallet balance exhausted (402) - stopping")
        if r.status_code >= 500 and attempt == 1:
            time.sleep(3)
            continue
        r.raise_for_status()
        d = r.json()
        _calls += 1
        if d.get("billing", {}).get("charged", True) and d.get("price"):
            _spent += float(d["price"]["amount"]["value"])
        if d.get("status") != "COMPLETED":
            raise RuntimeError(f"{endpoint} {d.get('status')}: {str(d.get('output'))[:200]}")
        return d.get("output") or {}
    return {}


def search(dest: str, limit: int) -> list[dict]:
    subs = " OR ".join(f"subreddit:{s}" for s in SUBREDDITS)
    out = _run("/reddit/search", {"q": f'"{dest}" ({subs})', "sort": "top", "time": "all", "limit": limit})
    return out.get("posts") or []


def _clean(t: str) -> str:
    t = re.sub(r"https?://\S+", "", t or "")
    return re.sub(r"\n{3,}", "\n\n", t).strip()


def thread_text(post_url: str) -> tuple[dict, str]:
    out = _run("/reddit/post", {"url": post_url, "limit": 100})
    post = out.get("post") or {}
    parts = [_clean(post.get("title", "")), _clean(post.get("text", ""))]
    comments = [c for c in out.get("comments") or []
                if c.get("author") not in SKIP_AUTHORS and len(_clean(c.get("text", ""))) >= 40]
    comments.sort(key=lambda c: c.get("score") or 0, reverse=True)
    for c in comments:
        parts.append(f"[comment, {c.get('score') or 0} points] {_clean(c['text'])}")
    text = "\n\n".join(p for p in parts if p)
    return post, text[:MAX_CHARS]


def top_destinations(n: int) -> list[str]:
    """Destinations with the most active places — where Reddit discussion is likeliest."""
    with db.connect() as c:
        rows = c.execute(
            """select d.name from destinations d join points_of_interest p on p.destination_id = d.id
               where p.is_active group by d.name order by count(*) desc limit %s""", (n,)).fetchall()
    return [r["name"] for r in rows]


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dest", action="append", default=[], help="destination name (repeatable)")
    ap.add_argument("--top-destinations", type=int, default=0)
    ap.add_argument("--skip-top", type=int, default=0, help="skip the first N of --top-destinations")
    ap.add_argument("--per-dest", type=int, default=3, help="threads kept per destination")
    ap.add_argument("--max-calls", type=int, default=400, help="hard cap on billed calls this run")
    ap.add_argument("--dry-run", action="store_true", help="search + fetch, don't write to the DB")
    a = ap.parse_args()

    dests = list(a.dest)
    if a.top_destinations:
        dests += top_destinations(a.top_destinations + a.skip_top)[a.skip_top:]
    seen: set[str] = set()
    staged = 0
    for dest in dests:
        if _calls >= a.max_calls:
            print(f"[reddit] call cap {a.max_calls} reached")
            break
        try:
            posts = search(dest, 15)
        except Exception as e:  # noqa: BLE001
            print(f"[reddit] search FAIL {dest}: {e}")
            continue
        kept = 0
        for p in posts:
            if kept >= a.per_dest or _calls >= a.max_calls:
                break
            pid = (p.get("id") or "").removeprefix("t3_")
            if not pid or pid in seen or (p.get("num_comments") or 0) < MIN_COMMENTS or p.get("nsfw"):
                continue
            seen.add(pid)
            key = f"reddit_{pid}"
            with db.connect() as c:
                ex = db.find_source_by_video_id(c, key)
            if ex:
                continue
            try:
                post, text = thread_text(p["link"].split("?")[0])
            except Exception as e:  # noqa: BLE001
                print(f"[reddit] fetch FAIL {p.get('link')}: {e}")
                continue
            if len(text) < MIN_CHARS:
                continue
            # Search matches comments too: a Japan trip report whose comments mention Goa comes
            # back for "Goa". Keep the thread only if the post itself names the destination.
            if dest.lower() not in f"{post.get('title', '')} {post.get('text', '')}".lower():
                continue
            kept += 1
            sub = post.get("subreddit") or p.get("subreddit")
            print(f"[reddit] {dest} | r/{sub} | {p.get('score')} pts {p.get('num_comments')} cmts | "
                  f"\"{(post.get('title') or '')[:60]}\" | {len(text)} chars")
            if a.dry_run:
                continue
            when = (post.get("published_at") or p.get("published_at") or "")[:10] or None
            res = ingest_text_source(
                platform="reddit", source_key=key, url=p["link"].split("?")[0],
                title=post.get("title") or p.get("title") or "", text=text, creator_name=f"r/{sub}",
                upload_date=when, popularity=int(p.get("score") or 0), trust_source=True,
                content_type="travel_guide", no_extract=True)
            if res.get("pending"):
                staged += 1
        print(f"[reddit] {dest}: kept {kept}  (calls {_calls}, ${_spent:.4f})", flush=True)
    print(f"[reddit] DONE: {staged} threads staged at transcript_fetched; {_calls} billed calls, ${_spent:.4f}")


if __name__ == "__main__":
    main()
