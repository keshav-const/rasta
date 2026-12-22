#!/usr/bin/env python3
"""One expansion wave, batched by ARTICLE (not by category), end to end.

    # Wikipedia categories (one per line) -> every member article, deduped, balanced
    PYTHONPATH=. python scripts/expand_wave.py --wiki-categories scripts/batches/expand100k/nature.txt

    # other inputs
    --wiki-searches FILE   search queries, top --limit articles each
    --titles FILE          explicit article titles
    --blog-urls FILE       blog/article URLs (one per line)
    --site wikivoyage      Wikivoyage instead of Wikipedia
    --workers 4 --limit 30 --dry-run (enumerate + plan only) --no-consolidate

Why article-level: wave 1 sharded *categories* round-robin; the rich "Archaeological sites in
<state>" lists all landed on one worker (710 articles) while the others had ~50–210 and idled.
Here every title is enumerated once (one polite process), de-duplicated across categories (an
article is often in several), filtered against what's already ingested, then dealt out evenly.

Rate limits: every HTTP call goes through pipeline.http — one request budget per host shared by
all workers — so adding workers adds LLM parallelism, not pressure on Wikipedia or a blog.
Blog URLs are interleaved by site so no worker queues behind a single site's budget.

Consolidates ONCE at the end (graph-wide passes must not run concurrently): resolve (with the
grounding gate) -> score -> geocode -> map/provenance/state snapshots, then prints the real
yield and the real token usage of this wave's sources.
"""
from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import os
import subprocess
import sys
import time
import urllib.parse
from collections import defaultdict
from itertools import zip_longest
from pathlib import Path
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "scripts"))

from pipeline import db  # noqa: E402

PY = sys.executable
RUNS = ROOT / "scripts" / "batches" / "expand100k" / "runs"
CONSOLIDATE = [
    ["scripts/resolve.py"],
    ["scripts/score.py"],
    ["scripts/hackathon_export/geocode_pois.py"],
    ["scripts/export_map_points.py"],
    ["scripts/export_provenance.py"],
    ["scripts/export_state_coverage.py"],
]
# gpt-4o-mini list price (USD per 1M tokens) — used only to print an estimate next to the
# measured token counts.
PRICE_IN, PRICE_OUT = 0.15, 0.60


HACK_ENV = Path("/Users/admin/Downloads/qloo-hackathon/.env")


def llm_env() -> dict:
    """Worker env: gpt-4o-mini via OpenAI, ALWAYS (same as run_expand.sh).

    Must override, not setdefault: importing pipeline.db loads the repo .env into os.environ,
    whose LLM_* point at Gemini (daily quota) with a Groq fallback (8k tokens/min). The first
    article-level run silently used those and lost 45 of 78 extractions to 429s.
    RASTA_LLM_API_KEY wins if set; otherwise the OpenAI key is read from the hackathon .env."""
    key = os.environ.get("RASTA_LLM_API_KEY", "")
    if not key and HACK_ENV.exists():
        for ln in HACK_ENV.read_text().splitlines():
            if ln.startswith("LLM_OPENAI_API_KEY="):
                key = ln.split("=", 1)[1].strip()
    if not key:
        raise SystemExit("no OpenAI key: set RASTA_LLM_API_KEY or LLM_OPENAI_API_KEY in the hackathon .env")
    env = {**os.environ, "PYTHONPATH": str(ROOT), "LLM_API_KEY": key,
           "LLM_BASE_URL": "https://api.openai.com/v1", "LLM_MODEL": "gpt-4o-mini",
           "GATE_MODEL": "gpt-4o-mini", "LLM_GATE_MODEL": "gpt-4o-mini"}
    for k in ("LLM_FALLBACK_API_KEY", "LLM_FALLBACK_BASE_URL", "LLM_FALLBACK_MODEL"):
        # empty, not removed: the worker's load_dotenv() would refill a missing key from .env.
        # A failed extraction should fail loudly, not drift to another model.
        env[k] = ""
    return env


def read_list(path: str) -> list[str]:
    with open(path, encoding="utf-8") as fh:
        return [ln.strip() for ln in fh if ln.strip() and not ln.strip().startswith("#")]


def log(run: Path, msg: str) -> None:
    line = f"[{dt.datetime.now():%H:%M:%S}] {msg}"
    print(line, flush=True)
    with (run / "summary.log").open("a") as fh:
        fh.write(line + "\n")


def graph_stats() -> dict:
    with db.connect() as c:
        e = c.execute("select count(*) n from points_of_interest where is_active").fetchone()["n"]
        g = c.execute("select count(*) n from points_of_interest where is_active and lat is not null").fetchone()["n"]
        s = c.execute("select count(*) n from sources where status='resolved'").fetchone()["n"]
    return {"entities": e, "geocoded": g, "resolved_sources": s}


def wiki_key(site: str, title: str) -> str:
    """Same key formula as ingest_wikipedia.ingest_title (pre-redirect title)."""
    url = f"https://en.{site}.org/wiki/{urllib.parse.quote(title.replace(' ', '_'))}"
    return f"{site}_" + hashlib.sha1(url.encode()).hexdigest()[:12]


def blog_key(url: str) -> str:
    return "blog_" + hashlib.sha1(url.encode()).hexdigest()[:12]


def already_ingested(keys: list[str]) -> set[str]:
    with db.connect() as c:
        rows = c.execute("select video_id from sources where video_id = any(%s) "
                         "and status in ('extracted','resolved')", (keys,)).fetchall()
    return {r["video_id"] for r in rows}


def interleave_by_host(urls: list[str]) -> list[str]:
    by = defaultdict(list)
    for u in urls:
        by[urlparse(u).netloc].append(u)
    return [u for group in zip_longest(*by.values()) for u in group if u]


def enumerate_items(args, run: Path) -> tuple[str, list[str]]:
    if args.blog_urls:
        urls = list(dict.fromkeys(read_list(args.blog_urls)))
        done = already_ingested([blog_key(u) for u in urls])
        todo = [u for u in urls if blog_key(u) not in done]
        log(run, f"enumerate: {len(urls)} blog URLs, {len(urls) - len(todo)} already ingested -> {len(todo)} to do")
        return "blog", interleave_by_host(todo)

    import ingest_wikipedia as w

    endpoint = w.SITES[args.site]
    titles: list[str] = []
    if args.titles:
        titles += read_list(args.titles)
    for label, path, fn in (("category", args.wiki_categories, w.category_titles),
                            ("search", args.wiki_searches, w.search_titles)):
        if not path:
            continue
        items = read_list(path)
        empty = 0
        for i, q in enumerate(items, 1):
            try:
                got = fn(endpoint, q, args.limit)
            except Exception as e:  # noqa: BLE001 — one bad category never stops the wave
                log(run, f"enumerate: {label} FAIL {q!r}: {e}")
                continue
            empty += not got
            titles += got
            if i % 25 == 0 or i == len(items):
                log(run, f"enumerate: {label} {i}/{len(items)} -> {len(titles)} titles so far ({empty} empty)")
    uniq = list(dict.fromkeys(titles))
    done = already_ingested([wiki_key(args.site, t) for t in uniq])
    todo = [t for t in uniq if wiki_key(args.site, t) not in done]
    log(run, f"enumerate: {len(titles)} titles, {len(titles) - len(uniq)} duplicates across lists, "
             f"{len(uniq) - len(todo)} already ingested -> {len(todo)} to do")
    return "wiki", todo


def launch(kind: str, items: list[str], args, run: Path) -> list[tuple[subprocess.Popen, Path]]:
    env = llm_env()
    n = max(1, min(args.workers, len(items)))
    shards = [items[i::n] for i in range(n)]  # round-robin: balanced to within one item
    procs = []
    for i, shard in enumerate(shards):
        f = run / f"shard_{i}.txt"
        f.write_text("\n".join(shard) + "\n")
        logf = run / f"shard_{i}.log"
        if kind == "blog":
            cmd = [PY, "scripts/ingest_blog.py", "--url-file", str(f)]
        else:
            cmd = [PY, "scripts/ingest_wikipedia.py", "--site", args.site, "--title-file", str(f)]
        procs.append((subprocess.Popen(cmd, cwd=ROOT, stdout=logf.open("w"), stderr=subprocess.STDOUT,
                                       env=env), logf))
    log(run, f"launched {n} workers: {', '.join(str(len(s)) for s in shards)} items each")
    return procs


def tally(logs: list[Path]) -> dict:
    t = defaultdict(int)
    for f in logs:
        for ln in f.read_text(errors="replace").splitlines():
            if "] ok -" in ln:
                t["ok"] += 1
            elif "already_ingested" in ln or "skip (already" in ln:
                t["already"] += 1
            elif "too short" in ln or "too_little_text" in ln:
                t["too_short"] += 1
            elif "FETCH FAIL" in ln or "skipped - extraction_error" in ln or "skipped - fetch_error" in ln:
                t["failed"] += 1
            elif "soft-404" in ln or "redirected to" in ln:
                t["error_pages"] += 1
            elif "backing off" in ln:
                t["backoffs"] += 1
    return dict(t)


def tokens_since(start: dt.datetime) -> tuple[int, int, int]:
    with db.connect() as c:
        r = c.execute(
            """select count(*) n,
                      coalesce(sum((raw_extraction->'extraction_metadata'->'usage'->>'prompt_tokens')::bigint),0) pin,
                      coalesce(sum((raw_extraction->'extraction_metadata'->'usage'->>'completion_tokens')::bigint),0) pout
               from sources where updated_at >= %s and raw_extraction is not null
               and extraction_model not like 'claude%%'""", (start,)).fetchone()
    return int(r["n"]), int(r["pin"]), int(r["pout"])  # sum() comes back as Decimal


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    src = ap.add_argument_group("input (one or more)")
    src.add_argument("--wiki-categories")
    src.add_argument("--wiki-searches")
    src.add_argument("--titles")
    src.add_argument("--blog-urls")
    ap.add_argument("--site", choices=["wikipedia", "wikivoyage"], default="wikipedia")
    ap.add_argument("--limit", type=int, default=30, help="per category/search cap on titles")
    ap.add_argument("--workers", type=int, default=4)
    ap.add_argument("--name", help="run name (default: from the input file)")
    ap.add_argument("--dry-run", action="store_true", help="enumerate + plan, ingest nothing")
    ap.add_argument("--no-consolidate", action="store_true")
    args = ap.parse_args()
    if not any((args.wiki_categories, args.wiki_searches, args.titles, args.blog_urls)):
        ap.error("give --wiki-categories, --wiki-searches, --titles or --blog-urls")
    if args.blog_urls and any((args.wiki_categories, args.wiki_searches, args.titles)):
        ap.error("blog URLs and Wikipedia inputs go in separate waves")

    name = args.name or Path(args.wiki_categories or args.wiki_searches or args.titles or args.blog_urls).stem
    start = dt.datetime.now(dt.timezone.utc)
    run = RUNS / f"{name}_{start.astimezone():%Y%m%d_%H%M%S}"
    run.mkdir(parents=True, exist_ok=True)
    before = graph_stats()
    log(run, f"wave {name!r} BEFORE {before}")

    kind, items = enumerate_items(args, run)
    (run / "manifest.json").write_text(json.dumps({"kind": kind, "site": args.site, "items": items}, indent=0))
    if args.dry_run or not items:
        log(run, "dry run — nothing ingested" if args.dry_run else "nothing new to ingest")
        return 0

    procs = launch(kind, items, args, run)
    logs = [lf for _, lf in procs]
    while any(p.poll() is None for p, _ in procs):
        time.sleep(60)
        t = tally(logs)
        done = sum(t.get(k, 0) for k in ("ok", "already", "too_short", "failed", "error_pages"))
        log(run, f"progress {done}/{len(items)} {t}")
    t = tally(logs)
    log(run, f"ingest done: {t}; worker exit codes {[p.returncode for p, _ in procs]}")

    if not args.no_consolidate:
        for step in CONSOLIDATE:
            out = run / (Path(step[0]).stem + ".log")
            rc = subprocess.run([PY, *step], cwd=ROOT, stdout=out.open("w"), stderr=subprocess.STDOUT,
                                env={**os.environ, "PYTHONPATH": str(ROOT)}).returncode
            log(run, f"consolidate: {step[0]} exit {rc}")

    after = graph_stats()
    n, pin, pout = tokens_since(start)
    log(run, f"wave {name!r} AFTER  {after}  (+{after['entities'] - before['entities']} entities, "
             f"+{after['geocoded'] - before['geocoded']} geocoded)")
    log(run, f"tokens: {n} sources, {pin:,} prompt + {pout:,} completion "
             f"≈ ${pin / 1e6 * PRICE_IN + pout / 1e6 * PRICE_OUT:.2f} at gpt-4o-mini list price")
    log(run, f"logs: {run.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
