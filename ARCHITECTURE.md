# Rasta — data pipeline & graph architecture

How the **data** behind Khoj is built: the cultural-graph model, the extraction pipeline, the
sources, and the engineering that makes it fast and robust. This is the "understand the whole data
product" narrative; [`pipeline-spec.md`](./pipeline-spec.md) is the stage-by-stage spec and
[`PROJECT_CONTEXT.md`](./PROJECT_CONTEXT.md) is the living status.

> **Two repos, one product.** This repo (`rasta`/`ts`) *builds* the graph (Python, batch, offline).
> The `rasta-api` repo *serves* it (Go, always-on). They share one Supabase Postgres database.
> See `rasta-api/ARCHITECTURE.md` for the serving side.

---

## 1. What Rasta is

A **verified cultural graph of India**: real places *and* living traditions (crafts, festivals,
cuisines, folk sports, dances…), where **every claim cites its source**. The moat isn't the places
— it's that each fact is backed by a real creator/source you can inspect ("receipts"), and that
culture is modeled as a first-class citizen, not just restaurants and hotels.

Scale: a multi-platform cultural graph — tens of thousands of entities (a large share of them
cultural: crafts, festivals, cuisines, dances, folk sports, art forms) across the whole of India,
with physical places geocoded to power the API's radius (`near`+`radius_km`) and bounding-box
(`bbox`) map queries. **Exact, current counts live in [STATS.md](STATS.md)** — a generated
snapshot (`python scripts/report_stats.py`), the single source of truth so numbers here don't
drift; `/v1/stats` reports the same headline live.

---

## 2. The data model (why it's a *graph*, not a list)

Five layers in Supabase Postgres:

- **`destinations`** — anchors: country / state (`region`) / city. Everything hangs off a
  destination. Carries official stats (e.g. tourist visits) in a `jsonb` column.
- **`points_of_interest`** — the entities. One `entity_type`:
  - physical: `poi`, `activity` (have lat/lng)
  - cultural (anchored to a *region*, no pin): `art_form`, `performing_art`, `craft`, `festival`,
    `cuisine`, `dish`, `sport`, `cultural` (generic catch-all)
  - Carries aggregated intelligence (specialities, tips, price level) + scores.
- **`sources`** — one row per ingested thing (a video, article, episode, wiki page). Platform,
  url, creator, date, the raw transcript/text, and the immutable `raw_extraction` jsonb.
- **`entity_evidence`** — **the moat**: the many-to-many link between an entity and the sources
  that mention it. Each row has a `stance` (recommended/mentioned/warned_against/mixed) and a
  `claims` jsonb array — each claim is `{field, value, evidence, timestamp_seconds, confidence}`.
- **`verification_data`**, resolution/review tables — bookkeeping.

**Why a graph?** Because the valuable questions are relational: *which sources back this place, how
much do they agree, across how many platforms, how recent* — that's exactly what the API's **trust**
and **freshness** signals compute from `entity_evidence` + `sources`. A flat list of places couldn't
answer them.

**Why cultural entities anchored to a region (no lat/lng)?** Kathakali isn't a pin — it's a Kerala
tradition. Modeling it as a region-anchored entity lets it carry the same sourced claims and dedupe
the same way as a place, while being honest that it has no coordinate.

---

## 3. The pipeline — 8 stages

Every source runs through the same stages (`pipeline/stages/stage1…stage8`), orchestrated by
`scripts/run.py` (one video) or the shared text backbone (everything else):

1. **input** — identify the source (URL/id).
2. **metadata** — fetch title, creator, date, etc. (and upsert a `sources` row).
3. **gate** — an LLM classifier: *is there extractable travel/culture here?* Scores both named
   places **and** region-anchored traditions as wanted. Junk (recipes with no place, unboxings)
   scores low and stops here. Curated adapters (blogs/wiki) **skip** the gate (`trust_source=True`)
   because it's tuned for terse YouTube metadata and mis-scores messy HTML.
4. **transcript** — for video, fetch captions (`youtube-transcript-api`); for audio, local Whisper.
5. **extract** — the core LLM call (`gpt-4o-mini`): turn the text into structured entities + claims
   + evidence. One call per source. The immutable result is stored in `sources.raw_extraction`.
   Source text is treated as untrusted: a system rule plus `_sanitize_transcript` neutralize
   prompt-injection markers before the call (audit 2.6). Output passes through
   `pipeline/schema.py → validate_extraction` (audit 2.3) — confidences clamped to `[0,1]`,
   malformed claims pruned, nameless entities dropped, bad enum values flagged — and the
   `extraction_metadata` records the model that **actually** answered (post-fallback) plus token
   usage and latency (audit 2.2). Chunk-merge keeps same-named entities of a different
   type/category **or destination** distinct (audit 2.1 / P1.1). Finally a **grounding** pass
   (audit P1.3) checks each claim's `evidence` quote against the source transcript
   (normalization-tolerant, Unicode-aware so Devanagari survives) and **quarantines** any claim
   whose quote isn't in the source into `unsupported_claims`, so only source-backed claims become
   displayed, scored evidence. All of this is locked by `evals/eval_extraction.py`.
6. **resolve** — match each extracted entity to a canonical `points_of_interest` row (next section).
7. **enrich** — (dormant) Google Places for prices/timings; deferred on cost.
8. **score** — recompute `recommendation_score` for affected entities (section 6).

**Why a gate before extract?** The extract LLM call costs money and tokens; the gate is a cheap
filter so we only pay to extract sources that actually contain places/culture.

---

## 4. Sources — one backbone, four adapters

All non-video sources run through **one function**, `pipeline/ingest.py → ingest_text_source()`,
which does gate → extract → persist for any text. So every adapter reuses the *same* extractor and
model, and a new source type is a thin adapter, not a new pipeline.

| source | adapter | how it gets text |
|---|---|---|
| **YouTube** | `scripts/run.py <url>` | captions via `youtube-transcript-api` |
| **Wikipedia/Wikivoyage** | `scripts/ingest_wikipedia.py` | MediaWiki API (title / category / search) |
| **Blogs** | `scripts/ingest_blog.py` | fetch + crude readability HTML→text |
| **Podcasts** | `scripts/ingest_podcast.py` | download audio → ffmpeg → **local faster-whisper** |
| **Reddit** | `scripts/ingest_reddit_monid.py` | public threads via the Monid gateway (Litescrape endpoints) |
| **Open gov** | `scripts/enrich_tourist_stats.py` | data.gov.in stats → `destinations.stats` |

**Why local Whisper for podcasts (not a paid API)?** A paid per-minute transcription API blew
through a month's budget in one test. `faster-whisper` on CPU is $0 — audio never leaves the
machine; only the text extraction uses the (cheap) LLM.

**The curated batch runner** (`scripts/run_batch.sh` + lists in `scripts/batches/`) themes
ingestion (cuisines, sports, dances, crafts, monuments, nature, pilgrimage…) and sets the OpenAI
env so extraction isn't capped. Video lists are curated with `yt-dlp ytsearch` for real IDs.
The graph grew through several curated rounds (`india_gaps`, `depth_breadth`, `india_wide`,
`frontier`, `frontier2`) that now cover **all Indian states + union territories**, tier-2/3 cities,
and cultural breadth — folk theatre, dance forms, crafts, textiles, folk music, festivals, regional
cuisines and traditional sports.

---

## 5. Resolution — turning extractions into canonical entities

Stage 6 (`scripts/resolve.py` / `stage6_resolve.py`) takes each extracted entity and either matches
it to an existing `points_of_interest` row or creates a new one, so "Golden Temple" mentioned by 9
sources becomes **one** entity with 9 evidence rows — not 9 duplicates. The match ladder:
**exact** normalized-name → **alias** → **fuzzy** (with a review queue for low-confidence /
ambiguous / unknown-destination / unknown-type cases). It also auto-seeds new destinations.

Only certain `entity_type`s are *resolvable* — the physical types plus the region-anchored cultural
types (that allow-list is how we added `sport` as a first-class type: migration + resolver
allow-list + extractor prompt).

**Why a review queue instead of auto-accepting fuzzy matches?** To keep the graph clean — a wrong
merge corrupts an entity's evidence. Borderline matches wait for a human rather than guess.

**Grounding gate** (`pipeline/grounding.py`, applied in `resolve_source`). For *text* sources
(blog, Wikipedia, Wikivoyage, Reddit) an extracted entity becomes evidence only if the stored text
actually names it — as a phrase, by every distinctive token, or by a transliteration "skeleton"
(Airavatesvara ≈ Airavateswara, Padmanabha Swamy ≈ Padmanabhaswamy); short names never fuzz, so
"Hawa" can't be grounded by "have". Error / soft-404 pages are quarantined (`status=failed`). Why:
a blog served an anti-bot "Sorry for inconvenience… 10000+ tours" page with HTTP 200 and the LLM
extracted 28 places from the tour listing — "Hawa Mahal" wasn't in the text at all. Speech
transcripts (video/podcast) are exempt: names are often misheard there. Measured on the live graph:
126 of 12,036 text evidence rows (1.0%) removed — mostly 4 soft-404 pages — and 28 entities left
with no support deactivated (`scripts/audit_grounding.py`, restorable JSONL backup); on 1,281
freshly extracted entities the gate dropped 1 (0.1%).

---

## 6. Scoring

`recommendation_score = 0.30·frequency + 0.20·recency + 0.20·sentiment + 0.15·authority +
0.15·depth`. It answers *how good is this place* — distinct from the API's **trust** (how
well-sourced) and **freshness** (how current), which are computed at serve time. `frequency_count`
(distinct sources) and the score are stored columns the API reads directly.

---

## 7. Geocoding

Physical places (`poi`/`activity`) get coordinates from a **concurrent, multi-provider** pass
(`scripts/hackathon_export/geocode_pois.py`): Photon · Nominatim · LocationIQ · Geoapify · Wikipedia
run **in parallel** (one worker each, throttled to its own rate limit), each miss is retried on
every provider it hasn't tried, and permanent failures are marked so they're never retried. Every
hit must fall inside **India's official boundary** (`pipeline/india_boundary.py`).

**India's official boundary, not a bounding box.** The check was a 6–37.6°N × 68–97.5°E
rectangle, which also holds Lahore, Sylhet, Kathmandu, Bhutan and western Tibet, so same-name
matches across the border got through: Mundgod's Ganden Monastery was placed at the original
one near Lhasa, and an Amritsar heritage walk in Lahore. Now both geocoders test against
DataMeet's state polygons (`scripts/data/README.md`). These follow the Government of India's
official map, so J&K and Ladakh include PoK, Gilgit-Baltistan, Aksai Chin and the Shaksgam
valley, and places beyond the LoC/LAC count as India. The same module assigns states for the
`/map` choropleth.
- **Offshore margin:** a point may sit ~16 km off the drawn coast. Coasts with no foreign
  territory within reach get ~33 km, for islets the polygons leave out (Pitti, Netrani).
  Tamil Nadu (Mannar is ~30 km from Dhanushkodi), the Andamans (the Coco Islands) and states
  with land borders keep 16 km.
- **No country filter on bounded searches:** OSM files PoK and Gilgit-Baltistan under Pakistan
  and Aksai Chin under China. So when a search is already bounded by the destination anchor,
  Nominatim gets no `countrycodes=in`; the polygon check stands in for it.
- **Lakshadweep:** the simplified state file had kept 5 of its 35 islands. Agatti, Bangaram and
  Kalpeni were missing, which left 25 real places unplaced. That one territory is now at full
  DataMeet detail.

**Places outside India** (`scripts/deactivate_foreign.py`, dry run by default). Articles about
India mention its neighbours, so extraction yields places in Bangladesh, Pakistan, Nepal, Sri
Lanka, Tibet and Myanmar. Resolve filed them under destinations named for those regions. The
India-only destination geocoder then anchored "Sri Lanka" in Karnataka and "Bhutan" in J&K, so
their places were geocoded wrongly *inside* India (Mount Kailash in Himachal, the Shwedagon
Pagoda in West Bengal), and a coordinate check alone can't find them. The script works from a
reviewed list of foreign destinations (plus a few named places under ambiguous ones such as
"Punjab"):
- **Foreign places:** deactivated, with `attributes.deactivated_reason`.
- **Indian places with coordinates outside the boundary:** coordinates cleared and `geo_tried`
  reset, so the geocoder places them again.

Applied 2026-12-24: 172 entities deactivated under 49 destinations, 10 coordinates cleared.
Extend the list after each wave's dry run.

**Why multiple providers instead of parallelizing one?** Free geocoders ban parallel hits to a
single service; running N providers concurrently multiplies throughput *without* tripping any one's
limit. This took coverage 86% → ~93%.

**Destination anchoring** (`scripts/geocode_destinations.py` → `audit_geocodes.py`). The bbox check
alone let the first India-wide hit for an ambiguous name win: Kutch's Wild Ass Sanctuary landed in
Karnataka (LocationIQ, 1,519 km off), a Bir hotel in the Andaman Sea. Destinations had no
coordinates (2 of 1,380), so each is now anchored: geocoder candidates for "<name>, India", each
with a radius from its own bounding box (town ≈ 40 km, district/state larger), and ambiguous names
are settled by the destination's own entities voting ("Bir" → Bir, Himachal — candidate #2 — by 15
votes). Stored in `destinations.lat/lng` + `stats.geo` (no migration). The POI geocoder then
searches *inside* the anchor (Nominatim/LocationIQ `viewbox+bounded`, Photon `bbox`, Geoapify
`circle`) and rejects hits beyond the radius. The audit resets coordinates outside their
destination's radius — but only where most of that destination's entities agree with the anchor
(contested anchors are reported, never acted on) — backing up every reset and recording
`attributes.geo_rejected`. Applied on the live graph: 1,257 of 1,380 destinations anchored;
of 8,867 judged coordinates 1,603 (18%) were outside their destination and reset for an anchored
re-geocode; 525 destinations (874 entities) had contested anchors and were left alone. A minority
anchor is still trusted when the outside points are scatter rather than a rival place (inside ≥ 5
and ≥ 2× the densest 50 km cluster outside) — that is what rescued Bir (15 inside, 22 scattered).

**Town-centre fallbacks and approximate points (2027-01).** Each provider's first hit was taken
without checking what it was. When a place isn't in OSM, "Harni Mahadev Temple, Bhilwara, India"
falls back to the town, so the temple was saved at Bhilwara's centre, on top of Mansarovar Jheel
and every other unknown Bhilwara place. 9,889 of 23,236 mapped places (43%) shared their exact
coordinates with another place; 188 destinations sat on one "India centroid" fallback point, so
their places had no real anchor (one point in Kerala held 50 temples from across India).
- *Geocoder:* a hit is rejected when it is an area (city, town, district, state, postcode,
  boundary) or carries the search's own city name. With no destination anchor the search is
  India-wide, so the hit must also carry the place's own name. A hit within 0.4 km of the
  destination's centre is saved but flagged `attributes.geo_precision = 'approximate'`.
- *Repair* (`scripts/fix_stacked_coords.py`, CSV backup first): 56 non-places (dishes, sports)
  lost their coordinates; 581 stacked points more than 150 km from their own destination, or
  whose destination was the centroid, were cleared for a fresh geocode; the other 10,292 stacked
  or centre points were kept and flagged approximate; the 188 centroid destinations were cleared
  for `geocode_destinations.py`.
- *Display:* the map keeps approximate points (the density per city is real) but draws them as
  hollow rings fanned out on a small spiral, labelled "approximate location"; the API returns
  `geo_precision: "approximate"` and the place page says so instead of printing coordinates.
  `geocode_pois.py --approximate` tries to upgrade them; a miss keeps the ring.
- *What goes on the map:* only `poi` and `activity` entities. Dishes, festivals, crafts and art
  forms belong to a city or state through `destination_id` and the evidence that names it, not
  to a point; they appear on city pages and in the API, never as map dots.

**Why places stayed unlocated, and the fix.** 1,475 places were marked failed. Two causes:
(1) misses got only one retry, so with 3–4 providers a place was marked failed without most of
them ever being asked — Nominatim finds Tashiding Monastery and Kataldhar Waterfall at once;
now each miss goes to every provider it hasn't tried. (2) Notable temples, caves and memorials
often aren't in OSM under the name their article uses (Rajiv Lochan Temple, Kohima War Cemetery)
— but the Wikipedia article carries coordinates. Wikipedia is now a provider: one search, and a
hit counts only if the article's title *is* the place (`_title_matches`: near-identical name, or
a title whose words are all in the name and cover half of it) — search also returns Rajim, Battle
of Kohima and "List of …" pages, which are rejected — and the coordinates pass the anchor check.
Short names must match almost exactly ("Ram Temple" ≠ "Rama Temple"). Re-run over the
1,475 failed places: 864 located (59%); the 611 left are mostly guesthouses, eateries and small
businesses no provider lists.

**Circuit breaker.** A startup probe isn't enough: Photon answered it and then dropped every
connection, and LocationIQ ran out of daily quota mid-run. Each failed query burned ~3 minutes of
retries, stalling that worker for hours. After 3 failures in a row a host is switched off for the
run, and its unfinished places go to the other providers.

---

## 8. The engineering war-stories (the senior signal)

These are the hard problems, and the kind of thing worth talking about in an interview:

- **Bulk scoring — ~37 min → ~42 s (~50×).** `score.py` originally reconnected to the DB twice
  *per POI* (~7,400 round-trips). Scoring is pure computation, so it now fetches all POIs + evidence
  in two queries over **one** connection, scores in memory, and writes back with one batched update.
- **Concurrent multi-provider geocoding** (section 7).
- **Transcript robustness.** YouTube IP-blocks bulk transcript pulls, and the library had **no
  timeout** — one dead socket once froze a whole batch for ~2 h. Fix: a timeout-enforcing HTTP
  session (connect 10s / read 20s) so a stall fails fast, **plus** a hard per-video subprocess
  timeout in the drain. Plus a global min-interval **pacing** throttle (shared across processes via
  a timestamp file) to stay under the per-IP rate limit, and a self-backoff auto-retry for blocked
  videos.
- **Podcast optimization.** Re-runs were re-downloading + re-transcribing episodes already in the
  graph (the ~1.5 h waste). Fix: **dedup before transcribe** (skip already-ingested by audio URL),
  an ffmpeg duration cap so one long episode can't run for hours, and faster greedy Whisper.

**The connection rule** (shared with the API): the Supabase **session pooler** drops idle
connections, so you must **never hold a DB connection across a network/LLM call**. `pipeline/db.py`
uses short-lived `psycopg` connections for exactly this reason — *except* `score.py`'s pure-compute
pass, which safely holds one connection because it does no network/LLM work in between.

---

## 8b. Quality evals (`evals/`)

The pipeline is graded, not trusted. `evals/` is a lightweight harness over the **real**
pipeline functions (no reimplementations) covering the three dimensions that silently
corrupt a provenance graph if they drift:

- **resolution/dedup** — labeled same/different name pairs run through the live
  `normalize`+`similarity`+threshold matcher. Hard invariant: **zero false auto-merges**
  (no two distinct real places ever auto-collapse). It also measures same-pair catch rate,
  surfacing the cases only the alias table (not string similarity) can resolve.
- **scoring/trust sanity** — property checks on `stage8_score.score_poi` (more corroboration
  never lowers a score, scores stay in `[0,1]`, fresher/recommended/deeper evidence ranks up,
  malformed claims don't crash) plus the `computeTrust` invariants. Invariants, not golden
  numbers, so re-tuning weights doesn't produce false failures.
- **gate** — the deterministic `decide()` thresholds always, and the real LLM `classify()` as
  an accept/reject confusion matrix under `--llm`.

`python evals/run_evals.py` runs the free deterministic suite (no DB, no LLM) and exits
non-zero on any regression; `.github/workflows/evals.yml` makes it a CI gate on every push/PR.
`--llm` adds the gate classifier run. See `evals/README.md`.

## 9. How the data reaches the API

They share **one Supabase Postgres database**. The pipeline writes `points_of_interest`,
`entity_evidence`, `sources`, `destinations`; the Go API reads them. There's no sync step or API
between them — the database *is* the interface. So after any ingestion you run the consolidation —
`resolve.py → score.py → geocode_pois.py` — and the new entities are immediately queryable through
the live API (trust/freshness recomputed per request from the fresh evidence).

Schema changes live in `supabase/migrations/` (timestamped `.sql`), applied against the live DB.
Both the graph tables and the API's `api_keys` table live here.

### The website's snapshots and launch weight (2027-01)

The Next.js site (`web/`) reads the API live, with three exceptions that are snapshots written by
`scripts/export_map_points.py`: `web/public/data/poi-points.json` (the /map points),
`web/data/hero-atlas.json` (grid cells for the homepage atlas) and `web/public/hero-atlas.svg`
(that atlas pre-rendered). The hero used to draw ~3,000 inline `<circle>`s, which React repeats in
its payload, so the homepage HTML was 1.15 MB; as one static, CDN-cached SVG it is ~15 KB gzipped
and the HTML is ~100 KB. The homepage map fetches its 3 MB snapshot only when scrolled near the
viewport, and the page is ISR (`revalidate = 300`) rather than rendered per visit, so a sleeping
Render instance no longer stalls first visitors. `app/sitemap.ts` is built from the same points
snapshot (every mapped city plus the 20k best-sourced places); `robots.ts`, the default
`opengraph-image.tsx` (the atlas as a share card) and canonical URLs on city/place pages all take
their origin from `web/lib/site.ts` (`NEXT_PUBLIC_SITE_URL`, set it when a custom domain goes live).
Extraction: subagents must only use places the text names (no inferred states), see `claude_extract.py`.

---

## 9b. Batching & rate limits

**`pipeline/http.py` — one polite HTTP layer for every fetcher** (Wikipedia, blogs, geocoders).
The rate limit is enforced **per host across all processes** (a file lock + last-request
timestamp per host under `$TMPDIR/rasta-ratelimit`), so N workers share one budget per site
instead of each taking their own; 429/5xx retry with exponential backoff + jitter honouring
`Retry-After`, and a 429 pushes the host's shared clock forward so *every* worker backs off.
Budgets: Wikipedia/Wikivoyage 0.5 s, Nominatim 1.1 s (policy), unknown hosts (blogs) 3 s. API keys
are redacted from every error message. Why: wave 1 ran 4 unspaced workers and Wikipedia answered
429 to 242 of 272 category listings.

**`scripts/expand_wave.py` — waves are batched by article, not by category.** Enumerate every
title once (one process), de-duplicate across lists (an article sits in several categories),
drop what's already ingested, then deal titles round-robin to N workers (balanced to within one).
Blog URLs are interleaved by site so no worker queues behind one site's budget. Consolidates once
(resolve with grounding → score → geocode → map/provenance/state snapshots) and reports measured
yield and token cost. Why: category sharding put every 30-article "Archaeological sites in X"
list on one worker (710 articles vs ~50–210 for the others).

**Two extractors, one contract** (`scripts/claude_extract.py`). Besides the API extractor
(gpt-4o-mini), articles can be extracted by Claude Code subagents: `prepare` fetches the text and
renders stage 5's exact system + user prompt to files; subagents write the JSON; `load` runs the
same `schema.validate_extraction` and evidence-quote grounding and persists it, then the normal
resolve (with the entity grounding gate) / score / geocode follows. `sources.extraction_model`
records which extractor produced every claim. Measured on a 12-article pilot (temples): 30
entities, 0 rejected by the grounding gate, 73/73 evidence quotes found verbatim in the text; ≈75k
subagent tokens (~6k per article) — vs ≈$0.001 per article on gpt-4o-mini (45-article run: 163k
prompt + 43k completion tokens ≈ $0.05).

**Calibration, and approving confidence-only holds** (`scripts/approve_review.py`). The resolver
auto-creates an entity at extraction confidence ≥ 0.70. The two extractors calibrate differently
on the same kind of article: gpt-4o-mini put 3% of 6,238 Wikipedia entities below 0.70, Claude
subagents (following the prompt's "named but thin = 0.5–0.69" literally) put 65% of 518 there —
so 312 real, grounded temples were held. `approve_review.py` approves only holds whose sole
reason was low confidence, from the chosen extractor, still grounded in the source text and ≥ 0.5;
they go through the normal matcher (no duplicates) and keep their original confidence. Applied:
308 created, 2 re-held as ambiguous fuzzy matches. Subagents now get a calibration rubric in
`AGENT.md` (0.9 subject / 0.8 described / 0.72 named in passing) matching the API extractor.
Measured cost of the 120-article Claude batch: ≈734k subagent tokens, about 15% of one Claude
Code session window (11% → 26%) — vs ≈$0.13 on gpt-4o-mini.

**Not every category member has places.** `prepare` skips titles that always came back empty —
navbox `Template:` pages, `Category:`/`Portal:`/`Outline of` pages, and church bodies (Diocese,
Synod, Conference…) — and any extract with under 400 characters of prose once `== headings ==`
are removed (a "List of" article whose tables the plaintext extract dropped). "List of" titles are
*not* filtered by name: List of Hindu temples in Tamil Nadu gave 100 places from its prose. In the
first 240-article temple wave, 10 of the first 12 outputs were empty before the filter existed.
Two category titles that redirect to the same article (e.g. a spelling variant) resolve to one
source key; `prepare` keeps the first, so no subagent extracts the same article twice.

**Videos through the same handoff.** `run.py --no-extract` runs stages 1–4 (metadata, the
gpt-4o-mini travel gate, transcript) and leaves the source at `transcript_fetched`;
`claude_extract.py prepare --pending youtube` renders those transcripts (up to 40k chars, one
subagent read — no chunking needed) with video rules in `AGENT.md`: evidence in the transcript's
own script, `timestamp_seconds` from the `[N]` line marker, stance from what the creator says, and
garbled caption names corrected only in `normalized_name` with `name_uncertain`. `load` updates the
existing source row instead of creating one. Discovery: `discover_yt.py` (YT_PER_QUERY results per
search, one video per channel).

**Provider pinning.** Wave workers are pinned to OpenAI gpt-4o-mini with the fallback provider
blanked: importing `pipeline.*` loads the repo `.env` (Gemini primary, Groq fallback at 8k
tokens/min), and an unpinned run silently lost 45 of 78 extractions to their 429s. Only one
geocoder runs at a time (`geocode_pois.py` takes a lock and exits if another copy holds it).

**Blogs** (`scripts/ingest_blog.py`): main-content extraction with trafilatura (menus, sidebars and
"related posts" no longer reach the extractor), and soft-404 / redirected-to-home pages are
rejected *before* the LLM call. Card-list pages (holidify "N places to visit in X": one
attraction per `.content-card`) are read card by card — trafilatura kept only the intro, 808 of a
30-place page's characters, vs 10,006 with every card's name, type, distance and description.
Discovery: holidify's `sitemap-destination-guides.xml` has a sightseeing page for 395 of our
destinations not yet ingested (robots.txt allows `/places/`). `ingest_blog.py --no-extract`
leaves pages at `transcript_fetched` for `claude_extract.py prepare --pending blog`, whose
`AGENT.md` takes stance from the author and skips site boilerplate.

**Reddit** (`scripts/ingest_reddit_monid.py`): Reddit never granted us an API app, so threads come
through [Monid](https://monid.ai), a pay-per-call gateway in front of third-party Reddit data
providers (key `MONID_API_KEY` in `.env`). Per destination it searches the travel subreddits
(r/IndiaTravel, r/SoloTravel_India, r/travelindia, r/IndianTravel; r/india and city subs are
mostly news) sorted by top, keeps threads with 8+ comments, and fetches the post plus up to 100
comments. The stored "transcript" is the title, post, then comments by score, each prefixed
`[comment, N points]` so the extractor can weigh agreement. Usernames and links are dropped;
the source row keeps the thread permalink, `creator_name = r/<subreddit>` and the post score as
popularity. Threads stop at `transcript_fetched`; `claude_extract.py prepare --pending reddit`
writes an `AGENT.md` that takes stance from the posters (recommended / warned_against /
mentioned) and skips places that are only asked about. The script prints Monid's per-call price
as it goes and stops at `--max-calls` or on a 402 (wallet empty). The older
`scripts/ingest_reddit.py` (reddit.com JSON directly) is kept but unused. See the ADR in
rasta-api/DECISIONS.md (2026-12-27).

---

## 10. Running it (quick reference)

```bash
# ingest (any mix of sources)
python scripts/run.py "https://youtu.be/..."
bash scripts/run_batch.sh wikipedia scripts/batches/<list>.txt
bash scripts/run_batch.sh blog      scripts/batches/<list>.txt
PODCAST_LIMIT=2 bash scripts/run_batch.sh podcast scripts/batches/<list>.txt
bash scripts/run_batch.sh video     scripts/batches/<list>.txt   # yt-dlp-curated IDs

# expansion waves (article-level batching, shared rate limits, consolidates at the end)
python scripts/expand_wave.py --wiki-categories scripts/batches/expand100k/nature.txt --workers 4
python scripts/expand_wave.py --blog-urls scripts/batches/<urls>.txt --workers 3
python scripts/expand_wave.py --wiki-categories <file> --dry-run      # plan only

# data-quality audits (dry run by default; --apply backs up before changing anything)
python scripts/audit_grounding.py
python scripts/geocode_destinations.py && python scripts/audit_geocodes.py
python -m unittest discover -s tests                                   # pipeline tests

# consolidate (fold new sources into the live graph)
python scripts/resolve.py && python scripts/score.py && \
  python scripts/hackathon_export/geocode_pois.py
```

Secrets (`SUPABASE_DB_URL`, the LLM key, optional geocoder/data.gov keys) live in a gitignored
`.env`. The LLM routes to OpenAI `gpt-4o-mini` for extraction (batch scripts export the OpenAI env;
the default is Gemini, which has caps).

---

## 11. One-paragraph summary

Media (YouTube, Wikipedia, blogs, podcasts) flows through one pipeline — **gate → extract →
resolve → score** — that turns it into a **graph** of places and traditions where every claim links
to its source. An LLM does the language work (gate + extract); deterministic code does the matching,
scoring, and geocoding. The whole thing is tuned for scale and robustness (50× scoring, concurrent
geocoding, hang-proof transcripts, free local audio), writes to one Supabase database, and that
same database is read live by the Go API — so the moat (sourced, verifiable culture) flows straight
from a creator's video to a developer's API call.
