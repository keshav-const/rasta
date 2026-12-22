# 100k-POI expansion

Infrastructure for growing the graph from ~12k to 100k+ entities by bulk-ingesting
Wikipedia/Wikivoyage **categories** across every cultural domain (monuments, temples, nature,
culture, food, textiles/crafts, performing arts, festivals) and every Indian state/UT.

## Why categories

`scripts/ingest_wikipedia.py --category "X"` pulls every article **page** in a category (it does
**not** recurse sub-categories) and runs each through the same gate-skipping extractor as the blog
adapter. Wikipedia is authoritative, culture-dense, and not IP-rate-limited — ideal for breadth.
These entities are **breadth** (often 1 Wikipedia source each → lower trust); they complement, not
replace, the video/podcast **depth** that gives the core graph its corroboration.

## Files

- `gen_categories.py` — generates the domain `*.txt` files below by crossing category-name
  templates with all states/UTs (+ national-level categories). Non-existent categories cost
  nothing (the ingester returns 0 titles and logs a miss), so it favours breadth. Idempotent.
- `monuments.txt`, `temples.txt`, `nature.txt`, `culture.txt`, `food.txt`,
  `textiles_crafts.txt`, `performing_arts.txt`, `festivals_food.txt` — one category per line.
- `wave0_measure.txt` — the small measurement wave used to calibrate article→POI yield.

## Run a wave

```bash
# regenerate the category lists (only needed if you edit gen_categories.py)
python scripts/batches/expand100k/gen_categories.py

# ingest one domain (up to 30 titles per category). Uses OpenAI gpt-4o-mini (no daily cap).
bash scripts/run_expand.sh wikipedia category scripts/batches/expand100k/monuments.txt 30

# ...then the others: temples, nature, culture, food, textiles_crafts, performing_arts, festivals_food

# consolidate after each wave (fold new sources into the graph + rank + geocode)
python scripts/resolve.py
python scripts/score.py
python scripts/hackathon_export/geocode_pois.py
```

Ingestion is idempotent: a source already `extracted`/`resolved` is skipped, so re-running a wave
only picks up new articles. `resolve.py` dedupes entities, so net-new POIs ≤ articles ingested.

## Cost & pacing

Extraction is gpt-4o-mini: roughly ~$0.001–0.002 per article. The ingester paces ~0.4s between
articles and each extraction adds a few seconds of OpenAI latency, so a wave of a few thousand
articles runs over hours — spread across the week. Watch spend on the OpenAI dashboard.

## Rate limits (learned in wave 1)

The first monuments run used 4 workers with no request spacing and Wikipedia answered
HTTP 429 to 242 of 272 category listings (only 48 articles ingested, +97 entities).
`ingest_wikipedia.py` now spaces API calls >=1 s per process, retries 429/503 with
exponential backoff honouring `Retry-After`, and sends `maxlag=5`. Re-running a wave is
safe: articles already ingested are skipped, so a re-run only fills what was dropped.

## Article-level waves (use this from now on)

`scripts/expand_wave.py` replaces `run_wave.sh`'s category sharding: it enumerates every title
once, de-duplicates across categories, skips already-ingested articles, deals titles evenly to N
workers, and consolidates once at the end (with the grounding gate and refreshed snapshots).
All HTTP goes through `pipeline/http.py`, whose per-host budget is shared by every worker, so more
workers means more LLM parallelism, not more pressure on Wikipedia or a blog.

```bash
PYTHONPATH=. python scripts/expand_wave.py --wiki-categories scripts/batches/expand100k/nature.txt --workers 4 --dry-run
PYTHONPATH=. python scripts/expand_wave.py --wiki-categories scripts/batches/expand100k/nature.txt --workers 4
```
