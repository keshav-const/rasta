# Travel Intelligence Engine — Project Context & Handoff

**Working name:** Rasta
**Scope:** India-wide, multi-source **cultural** travel graph (grew out of a Delhi/Gurgaon MVP)
**Last updated:** 2026-11-16
**Purpose of this file:** Full context so work can resume on a new device (or a fresh Claude session) without re-deriving anything. The architectural source-of-truth is [`pipeline-spec.md`](./pipeline-spec.md); the public overview is [`README.md`](./README.md); this file records what has actually been *built* and what's next.

> ⚠️ **Parts of §3–§12 below are from the original NCR/Windows MVP and are stale** (e.g. `C:\ts` paths, Python 3.14, Agnes AI LLM). Current reality: macOS at `/Users/admin/Downloads/ts`, venv `.venv-mac` (Python 3.9), extraction via `gpt-4o-mini` (OpenAI). The **Update log** and **§2** below reflect the current state; treat them as authoritative where they conflict with older sections.

---

## Update log — 2026-11 (India-wide cultural graph)

The project expanded from an NCR, YouTube-only, places-only MVP into an **India-wide,
multi-source cultural graph**.

**New: it's a cultural graph, not places-only.** `points_of_interest.entity_type` now
admits cultural entities — `art_form`, `performing_art`, `craft`, `festival`, `cuisine`,
`dish`, `sport`, `cultural` — each anchored to its region's destination (no lat/lng; attaches to a
geocoded destination). Gate (stage3) + extractor (stage5) + resolver (stage6) all updated;
widened via migration `20261104130000_cultural_entity_types.sql`.

**New sources** (all over the shared `pipeline/ingest.py → ingest_text_source` backbone):
- `scripts/ingest_wikipedia.py` — Wikipedia/Wikivoyage by title / `--category` / `--search`.
- `scripts/ingest_blog.py` — blogs/articles.
- `scripts/ingest_podcast.py` — podcasts, transcribed **locally** with faster-whisper (no paid API).
- `scripts/enrich_tourist_stats.py` — official data.gov.in state tourist-visit stats → `destinations.stats` (migration `20261105090000_destination_stats.sql`).

**Reliability + speed:**
- Transcript self-pacing (`TRANSCRIPT_MIN_INTERVAL_SEC` in stage4) + `scripts/auto_retry_blocked.sh` / `scripts/retry_blocked.py` to recover IP-blocked YouTube videos hands-off.
- **Scoring:** rewritten to one connection + bulk fetch/update — ~37 min → ~42 s (≈50×).
- **Geocoding:** `scripts/hackathon_export/geocode_pois.py` now runs a concurrent **multi-provider pool** (Photon · Nominatim · LocationIQ · Geoapify), marks permanent failures so they're never re-tried, and fast-fails — coverage 86% → ~93%. Keyless works; `LOCATIONIQ_API_KEY` / `GEOAPIFY_API_KEY` add speed. These lat/lng power the API's radius (`near`+`radius_km`) and bounding-box (`bbox`) map queries.

**LLM:** extraction is `gpt-4o-mini` (OpenAI, no daily cap) for batches; the gate/extractor stay provider-agnostic.

---

## 1. What this is

A pipeline + web product that turns YouTube travel/food videos into a **ranked, structured travel knowledge graph**. It ingests a video, checks it's travel content, pulls the transcript, extracts every named place with claims + evidence, resolves those mentions to canonical Points of Interest, scores them, and presents the aggregate as a public site ("what the graph knows about a place") plus an admin console.

Framing note: it is a **travel-graph aggregator**, not "creator recommendations." Public copy uses "aggregated / backed by N sources / the verdict," never "creators say."

---

## 2. Current status at a glance

| Layer | State |
|-------|-------|
| Supabase schema (cloud) | ✅ applied (12 tables + seed) |
| Pipeline Stage 1 — Input/validation | ✅ built |
| Stage 2 — Metadata (YouTube API) | ✅ built |
| Stage 3 — Travel gate (LLM) | ✅ built |
| Stage 4 — Transcript retrieval | ✅ built |
| Stage 5 — AI extraction (+ chunking) | ✅ built |
| Stage 6 — Entity resolution | ✅ built (Google Places verify deferred) |
| Stage 7 — Enrichment (Google Places) | ✅ built — **dormant until `GOOGLE_PLACES_API_KEY` is set** (runner no-ops without it) |
| Stage 8 — Scoring | ✅ built |
| Web — public site | ✅ built (design-polished) |
| Web — admin console | ✅ built + **password-gated auth** (see §12) |

**Data (India-wide):** a multi-platform cultural graph — active entities across 5 source
platforms (Wikipedia, YouTube, blogs, podcasts, Wikivoyage), with cultural entities modeled as
first-class types (poi · cultural · cuisine · dish · activity · festival · sport · craft ·
performing_art · art_form) and most physical places geocoded, plus 24 states enriched with
official tourist-visit stats. **Exact, current counts live in [STATS.md](STATS.md)** — generated
by `python scripts/report_stats.py` (the single source of truth; don't hand-copy numbers here).
`/v1/stats` reports the same headline (resolved sources only) live from the DB.

- Sources are ingested in batches (Wikipedia by theme/category, blog listicles, YouTube
  discovery, podcasts) then consolidated with `resolve.py → score.py → geocode_pois.py`.
- **Known data note:** some older evidence rows have malformed `claims` (occasionally a
  string instead of a dict); `stage8_score` now skips these defensively.

---

## 3. Repository layout (`C:\ts`)

```
C:\ts\
  pipeline-spec.md          # architecture spec (source of truth)
  PROJECT_CONTEXT.md        # this file
  .env                      # SECRETS (gitignored) — see §8
  .env.example              # template
  .gitignore
  requirements.txt          # python deps
  .venv/                    # python virtualenv (local, not portable)

  supabase/
    config.toml             # local stack config (analytics disabled for Windows)
    seed.sql                # delhi + gurgaon destinations + 16 areas (idempotent)
    README.md
    migrations/
      20260630120000_init_schema.sql       # 12 tables, indexes, checks, triggers
      20260701120000_extend_match_type.sql # adds 'new','review' to match_type check

  pipeline/                 # python package
    config.py               # env loader (reads C:\ts\.env)
    db.py                   # psycopg3 access layer (all DB helpers)
    llm.py                  # provider-agnostic OpenAI-compatible LLM client
    normalize.py            # name normalization, slug, levenshtein, dest mapping
    stages/
      stage1_input.py       # URL validate + video_id + duplicate check
      stage2_metadata.py    # YouTube Data API v3
      stage3_gate.py        # travel-gate classifier (cheap LLM)
      stage4_transcript.py  # youtube-transcript-api (manual->auto, hi+en)
      stage5_extract.py     # extraction prompt + chunking + merge
      stage6_resolve.py     # exact/alias/fuzzy match -> POI + evidence
      stage7_enrich.py      # Google Places (New) v1 searchText -> google_* cols + verification_data
      stage8_score.py       # recommendation_score + claim rollups
  scripts/
    run.py                  # runs Stages 1–5 for one URL:  python scripts/run.py <url> [--force]
    resolve.py              # runs Stage 6 over all extracted sources
    enrich.py               # runs Stage 7 over POIs (no-op without GOOGLE_PLACES_API_KEY; --force re-fetches)
    score.py                # runs Stage 8 over all POIs

  web/                      # Next.js 16 app (public + admin)
    package.json            # scripts: dev(4321), admin(4322), build, start
    next.config.ts          # distDir = env NEXT_DISTDIR (lets 2 servers coexist)
    middleware.ts           # 404s /admin unless ADMIN_ENABLED=true; else requires valid session cookie (redirects to /admin/login)
    .env.local              # SECRETS for web (gitignored)
    lib/
      supabase.ts           # server-only admin client (service_role)
      normalize.ts          # TS mirror of normalize.py (admin POI creation)
      types.ts              # Poi type
      auth.ts               # HMAC session token + password check (runtime-agnostic: edge + node)
      session.ts            # server-only isAuthenticated() (reads cookie via next/headers)
    app/
      layout.tsx            # root: fonts + SVG liquid-glass filter def
      globals.css           # design tokens, fonts, grain, glass, animations
      page.tsx              # PUBLIC home (hero + carousel + paginated grid + areas)
      poi/[slug]/page.tsx   # PUBLIC poi detail (verdict + details + sources)
      actions.ts            # server actions (verify POI, review queue decisions)
      admin/
        layout.tsx          # admin sidebar shell (short-circuits to bare login when unauth'd; logout button)
        page.tsx            # dashboard
        sources/page.tsx
        pois/page.tsx       # list + verify
        review/page.tsx     # work the review queue (merge/create/reject)
        login/
          page.tsx          # password login form
          actions.ts        # login() / logout() server actions (set/clear session cookie)
      _components/
        ui.tsx              # PageHeader, Stat, Badge, Table
        nav.tsx             # admin NavLink (active state)
        site-header.tsx     # public liquid-glass navbar (adaptive)
        GlassSurface.tsx    # React Bits liquid-glass (RGB displacement)
        GlassSurface.css
        reveal.tsx          # motion scroll reveals
        blobs.tsx           # animated hero orbs
        photo.tsx           # procedural category tile (real photos = Stage 7)
        poi-card.tsx        # equal-height card, hover zoom
        carousel.tsx        # featured carousel (client)
        paginated-grid.tsx  # explore grid pagination (client)
    public/
      fonts/                # clash-display.woff2, general-sans.woff2 (+italic)
      hero/                 # india-gate / humayun / jama-masjid / qutub .jpg
```

---

## 4. Supabase (cloud)

- **Project ref:** `dpiyjrqltasladvprjjp`  · **Region:** ap-south-1 (Mumbai)
- **URL:** `https://dpiyjrqltasladvprjjp.supabase.co`
- **Dashboard:** https://supabase.com/dashboard/project/dpiyjrqltasladvprjjp
- **DB connection (for psql / pipeline):** use the **Session pooler (IPv4)**:
  `postgresql://postgres.dpiyjrqltasladvprjjp:<DB_PASSWORD>@aws-1-ap-south-1.pooler.supabase.com:5432/postgres`
  ⚠️ The **direct** endpoint `db.<ref>.supabase.co:5432` is **IPv6-only** and unreachable from most local/Docker networks — always use the pooler.
- **Schema:** 12 tables — `sources, destinations, areas, points_of_interest, entity_evidence, verification_data, users, user_entities, user_submissions, entity_aliases, entity_resolution_log, resolution_review_queue`. Applied to cloud via psql; recorded in `supabase_migrations.schema_migrations`.
- ⚠️ **Free-tier projects auto-pause after ~7 days idle.** Symptom: `<ref>.supabase.co` won't resolve (NXDOMAIN) and the pooler returns "Tenant not found." Fix: open the dashboard and click **Restore/Resume**. Schema + data survive pausing.

---

## 5. Pipeline (Python)

- **Python 3.14**, venv at `C:\ts\.venv`. Deps in `requirements.txt` (python-dotenv, psycopg[binary], requests, youtube-transcript-api).
- **DB access:** psycopg3 straight to the pooler (not supabase-py). Connections must be **short-lived** — never hold one open across an LLM/network call (the pooler drops idle connections).
- **LLM is provider-agnostic** (OpenAI-compatible `/chat/completions`). Swap providers by editing 3 env vars only (`LLM_API_KEY`, `LLM_BASE_URL`, `LLM_MODEL`). Currently using **Agnes AI** — `agnes-2.0-flash`, base `https://apihub.agnes-ai.com/v1`. `llm.py` has retries/backoff, tolerant JSON parsing, and truncation detection (`finish_reason=length`).
- **Stage 5 chunking:** transcripts > 13k chars are split into ~5-min windows (30s overlap), extracted per chunk, then merged (dedupe by name + compatible area, union claims). `extract_auto()` also falls back to chunking if a single call truncates.
- **Status flow** on `sources.status`: `pending → metadata_fetched → gated → transcript_fetched → extracted → resolved`; failures set `failed` + `failure_reason`.

**Run the pipeline:**
```bash
cd /c/ts
./.venv/Scripts/python.exe scripts/run.py "https://youtu.be/VIDEOID"   # Stages 1–5
./.venv/Scripts/python.exe scripts/resolve.py                          # Stage 6 (batch)
./.venv/Scripts/python.exe scripts/score.py                            # Stage 8 (batch)
```
Windows console note: prefix inline scripts with `PYTHONUTF8=1` (cp1252 crashes on Devanagari/emoji; `scripts/run.py` already reconfigures stdout).

---

## 6. Web app (Next.js 16)

- **Stack:** Next 16 (App Router, Turbopack) · Tailwind v4 · `@supabase/supabase-js` · `motion` (framer) · `cross-env`.
- **Two sites, one codebase:**
  - **Public** — `npm run dev` → http://localhost:4321 (no admin; middleware 404s `/admin`).
  - **Admin** — `npm run admin` → http://localhost:4322/admin (`ADMIN_ENABLED=true` + `NEXT_DISTDIR=.next-admin`). Separate build dir so both dev servers run simultaneously without clashing on `.next`.
- **Admin data access** uses the **service_role** key via `lib/supabase.ts` — **server-only** (never exposed to the browser). Mutations are server actions in `app/actions.ts`.
- **Public data** uses the anon key (server-side fetches here too, via the same admin client for simplicity in MVP).
- **Design system ("Rasta", editorial "field notes"):**
  - Self-hosted variable fonts (`public/fonts`): **Clash Display** (display) + **General Sans** (UI). Not `next/font/google` (its build-time fetch is flaky offline).
  - Palette tokens in `@theme` (globals.css): `ink #17140F`, `paper #F4EEE3`, `vermilion #EA4E1B`, `teal #0E5C55`. Use `bg-ink`, `text-vermilion`, etc.
  - Utilities: `.grain`, `.glass`/`.glass-dark`, `.liquid-glass`, `.lift`, `.kenburns`, `.no-scrollbar`.
  - **Liquid-glass navbar:** React Bits `GlassSurface` (per-RGB-channel `feDisplacementMap` refraction) with an adaptive backing so it stays visible on both dark hero and light content. Chrome only partially supports `backdrop-filter: url()`, so it falls back to frosted glass there; Firefox shows full refraction.
  - Hero uses a real licensed Delhi photo (`public/hero/india-gate.jpg`, from Wikimedia Commons) via `next/image` with a slow ken-burns zoom.

---

## 7. Prerequisites on a new device

1. **Python 3.14+**, **Node 20+** (dev used Node 24), **git**.
2. **Docker Desktop** — only needed for the *local* Supabase stack (`supabase start`); not required to work against the cloud project.
3. **Supabase CLI** — was installed as a standalone binary at `~/.local/bin/supabase.exe` (not on PATH; not in winget). Install via `scoop install supabase` or download from GitHub releases. Only needed for local stack / migrations tooling — cloud can be hit directly with psql.
4. Bootstrap:
   ```bash
   cd /c/ts
   py -m venv .venv
   ./.venv/Scripts/python.exe -m pip install -r requirements.txt
   cd web && npm install
   ```
5. Recreate the two secret files (see §8), then run pipeline / web as above.

---

## 8. Secrets (recreate `.env` files — NOT committed)

These live in `C:\ts\.env` and `C:\ts\web\.env.local` on the current device. They are gitignored, so **copy them across manually or recreate from the dashboards.** Do not paste real secret values into this doc or any committed file.

**`C:\ts\.env`:**
```
SUPABASE_URL=https://dpiyjrqltasladvprjjp.supabase.co
SUPABASE_REF=dpiyjrqltasladvprjjp
SUPABASE_ANON_KEY=<from dashboard: Settings > API>
SUPABASE_SERVICE_ROLE_KEY=<secret: Settings > API>
SUPABASE_DB_URL=postgresql://postgres.dpiyjrqltasladvprjjp:<DB_PASSWORD>@aws-1-ap-south-1.pooler.supabase.com:5432/postgres
YOUTUBE_API_KEY=<Google Cloud: YouTube Data API v3>
GOOGLE_PLACES_API_KEY=<not set yet — needed for Stage 7>
LLM_API_KEY=<Agnes AI key>
LLM_BASE_URL=https://apihub.agnes-ai.com/v1
LLM_MODEL=agnes-2.0-flash
LLM_GATE_MODEL=            # optional; defaults to LLM_MODEL
```

**`web/.env.local`:**
```
SUPABASE_URL=https://dpiyjrqltasladvprjjp.supabase.co
SUPABASE_SERVICE_ROLE_KEY=<secret>
NEXT_PUBLIC_SUPABASE_URL=https://dpiyjrqltasladvprjjp.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=<anon>
ADMIN_PASSWORD=<admin console password — change from the dev default>
ADMIN_SESSION_SECRET=<random 32+ byte hex, e.g. `openssl rand -hex 32`; changing it logs everyone out>
```
The admin password is set locally in the gitignored `.env` (`ADMIN_PASSWORD`) and is
**never committed**. Rotate it before deploying and keep it only in the environment.

---

## 9. What's next (roadmap)

**Rasta API (Go) — now built.** The data/graph is mature and multi-source; the product value
is exposing it, and the scalable, monetised **Go REST API** over the graph (separate repo
`rasta-api`, `chi` + `pgx`/`sqlc` + `go-redis`) now ships. Milestone status:

- **M0 data & schema** ✅ · **M1 Go API core** ✅ — `/v1/places`, `/v1/entities?type=festival`,
  `/v1/cities`, `/v1/stats`, cursor pagination, plus radius (`near`+`radius_km`) and bounding-box
  (`bbox`) map queries off the geocoded coordinates.
- **M2 scalable layer** ✅ — API-key auth → plans, Redis rate-limiting + anti-scraping, ETag/304
  caching, tests + GitHub Actions CI.
- **M3 developer portal** ✅ — Supabase-Auth signup/login, a dashboard that creates/revokes API
  keys and shows per-key usage, Scalar-rendered docs.
- **M4 Razorpay paywall** ✅ (functionality complete) — Free/Pro/Enterprise plans, subscription +
  webhook → plan flip; live Razorpay keys still to be added to activate.
- **M5 (consumer site)** and **M6 (polish)** are still pending.

Schema groundwork (api_keys, subscriptions, api_usage, destinations.country) is applied.

**Data sources — effectively complete.** Covered: YouTube, Wikipedia/Wikivoyage, blogs,
podcasts (local whisper) + open-gov tourist stats. Remaining candidates are low-value:
forums/Reddit (`ingest_reddit.py` exists but shelved — app-rejected), other UGC. Not worth
more effort before the API.

**Deferred / optional**
1. **Stage 7 — Enrichment (Google Places).** Code built (`stage7_enrich.py` + `scripts/enrich.py`), dormant — needs `GOOGLE_PLACES_API_KEY`. The real fix for per-POI prices/opening-hours/ratings (data.gov.in has no such dataset). Deferred by owner (cost).
2. **Real POI photos** on cards / POI hero (Places `google_photos`, or Unsplash). Currently procedural tiles.
3. **Resolve cache** — cache `list_pois_for_destination` per run to cut redundant per-entity fetches in stage6 (smaller win than the score/geocode fixes already shipped).

**Before any deploy**
4. **Admin authentication.** ✅ *Done* — signed-cookie password gate (§12). Still single shared credential; upgrade to Supabase Auth if multiple admins / audit trail needed.
5. **Deploy** (Vercel). Decide: two projects (public/admin) or one with env-gated routes. Set `ADMIN_ENABLED`, `ADMIN_PASSWORD`, `ADMIN_SESSION_SECRET` on the admin deployment.

**Quality / correctness**
6. Entity-resolution improvements: alias learning from manual reviews, better fuzzy/cross-video merging, drop generic listicle entries ("Water Parks in Delhi NCR"), geo-proximity matching.
7. Verify the scoring weights once there's more data; tune `FREQUENCY_CAP`.

**Design polish (optional)**
8. Per-city hero rotation (4 Delhi images already downloaded), guaranteed Chrome glass refraction via canvas/WebGL if the fallback isn't enough, more micro-interactions.

**Deferred per spec (Phase 2+)**
9. Transportation layer, seasonality, activity entity type, blog/article ingestion, community verification, credit system, end-user auth.

---

## 10. Gotchas / lessons (so we don't relearn them)

- **Supabase free project auto-pauses (~7 days idle)** → restore in dashboard; DNS NXDOMAIN + "tenant not found" is the tell.
- **Use the IPv4 session pooler**, not the IPv6-only direct DB endpoint.
- **Never hold a DB connection open across an LLM call** — pooler drops it (`server closed the connection unexpectedly`). Open connections per-operation.
- **Windows console is cp1252** → force UTF-8 (`PYTHONUTF8=1`; `run.py` reconfigures stdout) or Devanagari/emoji crash prints.
- **`TaskStop` on `npm run dev` leaves an orphan node** holding the port → next start = `EADDRINUSE`. Kill by port: PowerShell `Get-NetTCPConnection -LocalPort 4321 | Stop-Process`.
- **Two dev servers need separate `NEXT_DISTDIR`** or they clash on `.next`.
- **Extraction truncates on many-entity videos** (output token cap) → chunking handles it (`extract_auto`).
- **Gate prompt must score by *entity extractability*** (food/place reviews = high), else the model wrongly rejects food videos as "not travel."
- **Chrome `backdrop-filter: url()` support is partial** → liquid glass falls back to frosted; full refraction shows in Firefox.
- **Public site must never link to admin** (it doesn't); admin is now password-gated (§12).
- **macOS vs Windows (project moved to `/Users/admin/Downloads/ts`):** the committed `.venv/` (Windows `Scripts/` layout) and `web/node_modules/` (Windows `@next/swc-win32` binary) are **not portable**. On mac: make a fresh venv (`python3 -m venv .venv-mac`) and re-run `npm install` in `web/` (swaps in `@next/swc-darwin-*`). Copied `node_modules` also carries `com.apple.quarantine` xattrs that block execution (`bad interpreter: Operation not permitted`) — `xattr -dr com.apple.quarantine node_modules` or just reinstall. Only Python 3.9 is on this mac (spec wants 3.14); pipeline runs on 3.9 because every module uses `from __future__ import annotations`.
- **Kill a stuck dev server by port on mac:** `lsof -ti tcp:4322 | xargs kill -9` (the Windows `Get-NetTCPConnection` equivalent).

---

## 11. Quick resume checklist

```bash
# 0. If the Supabase project is paused, restore it in the dashboard first.
# 1. Bootstrap (new device only)
cd /c/ts && py -m venv .venv && ./.venv/Scripts/python.exe -m pip install -r requirements.txt
cd web && npm install && cd ..
# 2. Recreate .env and web/.env.local (see §8)
# 3. Run the web apps
cd web
npm run dev     # public  -> http://localhost:4321
npm run admin   # admin   -> http://localhost:4322/admin
# 4. Run the pipeline on a new video
./.venv/Scripts/python.exe scripts/run.py "<youtube url>"
./.venv/Scripts/python.exe scripts/resolve.py
./.venv/Scripts/python.exe scripts/score.py
# 5. (optional) enrich with Google Places — only runs if GOOGLE_PLACES_API_KEY is set
./.venv/Scripts/python.exe scripts/enrich.py
```

**macOS equivalent** (this device — see §10): use `python3 -m venv .venv-mac` then
`./.venv-mac/bin/python scripts/run.py ...`; `cd web && npm install` to swap in the
darwin SWC binary; kill dev servers with `lsof -ti tcp:4322 | xargs kill -9`.

---

## 12. Admin auth (password gate)

The admin console (`:4322`) is gated by a **signed, expiring session cookie** —
chosen over Supabase Auth because the console uses the `service_role` key and
bypasses RLS entirely, so auth here is purely a login gate (RLS isn't in play).
Single shared credential; upgrade to Supabase Auth if you need multiple admins,
per-user audit trail, or to reuse it for Phase-2 end-user auth.

- **Two gates on `/admin`** (`web/middleware.ts`): (1) port gate — 404 unless
  `ADMIN_ENABLED=true` (so the public `:4321` server never exposes admin); (2)
  auth gate — every `/admin/*` route except `/admin/login` needs a valid session
  cookie, else redirect to `/admin/login`.
- **`web/lib/auth.ts`** — runtime-agnostic (Web Crypto HMAC-SHA256 + base64url,
  no `next/headers`), so it works in BOTH the Edge middleware and Node server
  actions. `createSessionToken()` (7-day expiry), `verifySessionToken()` (fails
  closed on bad sig / expiry / garbage), `verifyPassword()` (constant-time-ish vs
  `ADMIN_PASSWORD`, fails closed if unset).
- **`web/lib/session.ts`** — server-only `isAuthenticated()` reading the cookie
  via `next/headers`; used by `admin/layout.tsx` to render the login page bare
  (no sidebar / no DB counts) when signed out. Defense-in-depth behind middleware.
- **`web/app/admin/login/`** — `page.tsx` (password form) + `actions.ts`
  (`login()` sets the httpOnly cookie then redirects to `/admin`; `logout()`
  clears it). Sign-out button lives in the admin sidebar.
- **Env** (`web/.env.local`, §8): `ADMIN_PASSWORD`, `ADMIN_SESSION_SECRET`.
  Rotating the secret invalidates all existing sessions.
- **Verified 2026-07-29:** unauth'd `/admin` + `/admin/pois` → 307 `/admin/login`;
  login page → 200; token sign/verify + password logic unit-tested (7/7 incl.
  tampered/expired/empty rejection). Note: server actions can't be driven by a
  plain curl POST (they need the RSC action protocol) — test login end-to-end in
  a browser.
