# Khoj — Audit Remediation Plan

_Created 2026-11-21. Source: external "Khoj — Complete Technical Issue Audit" (a static
code + docs review; the app was **not** executed, so items are code-review findings /
verification items, not confirmed production incidents)._

This plan records, for every audit finding: the **verdict** (verified against the actual
code), whether it's a **legit gap**, and **how to fix it** — prioritised P0 → P3. Nothing
here has been applied yet; this is the work queue.

Repos: `ts` (pipeline + Next.js consumer/portal, this repo) · `rasta-api` (Go API).

---

## Scorecard (what's actually true)

| ID | Finding | Verdict | Severity | Fix effort |
|----|---------|---------|----------|-----------|
| 1.1 | CORS omits `X-API-Key` / `Authorization` headers | ✅ TRUE | P1 (not P0 — keyless + server-side use unaffected) | XS |
| 1.2 | `FullEvidence` plan entitlement modeled + documented, never enforced | ✅ TRUE | P1 | S |
| 1.3 | Trust score can go negative (unused `clamp01`) | ✅ TRUE | P1 | XS |
| 1.4 | `find_alias` is global, not destination-scoped | ✅ TRUE | P1 | S |
| 2.1 | `_merge` can combine same-named distinct entities | ✅ DONE (2026-12-14) — type/category tie-breaker in `_merge`; locked by `evals/eval_extraction.py` | P2 | S |
| 2.2 | LLM fallback records configured model, not actual | ✅ DONE (2026-12-14) — `llm.ChatResult` surfaces real model+tokens+latency; stored in `extraction_metadata.usage` | P2 | S |
| 2.3 | Shallow extraction output validation | ✅ DONE (2026-12-14) — `pipeline/schema.py` coercing validator (clamp/prune/drop/enum-flag) | P2 | M |
| 2.4 | No AI evaluation framework (precision/recall/F1) | ✅ DONE (2026-12-05) — `evals/` suite: resolution dedup (0 false-merge invariant), scoring/trust sanity, gate confusion matrix; deterministic CI gate + opt-in LLM run | **P1 for positioning** | L |
| 2.6 / 6.4 | No prompt-injection hardening on source text | ✅ DONE (2026-12-14) — `_SYSTEM` data-not-instructions rule + `_sanitize_transcript` marker redaction | P2 | S |
| 2.7 / 2.8 | "Trust" ≠ truth; "freshness" ≠ currently-true | ✅ FAIR (labeling) | P2 | S |
| 3.1 / 4.1 | API errors render as "empty results" | ✅ TRUE | P2 | S |
| 3.3 / 6.3 | Unbounded query params | ⚠️ PARTLY — `limit` already clamped per-plan | P2 | S |
| 5.1 | Supabase mutation `{error}` never inspected | ✅ TRUE | P1 | S |
| 5.2 | Razorpay webhook has no idempotency / event-id dedup | ✅ TRUE | P1 | S |
| 5.3 | Webhook has no ordering / timestamp guard | ✅ TRUE | P1 | S |
| 6.1 | Dev admin password committed in `PROJECT_CONTEXT.md` | ✅ TRUE | P1 | XS |
| 7.1 | Stats drift across docs (hand-maintained counts) | ✅ DONE (2026-12-05) — /v1/stats counts resolved sources only; `scripts/report_stats.py` generates canonical STATS.md; docs link to it | P2 | M |
| 7.2 | `pipeline-spec.md` still describes old NCR MVP | ✅ DONE (2026-12-14) — rewritten to v2.0 all-India multi-source spec; MVP/NCR body removed, STAGE-N structure kept | P2 | M |
| 8.x | No integration / e2e / load tests | ✅ DONE (2026-12-14) — Vitest unit layer + Playwright e2e smokes (`web/e2e`) + k6 load script (`load/`); Go handlers covered by `*_test.go` | P2 | L |
| 3.6 | No structured logging / request IDs / p95 | ✅ DONE (2026-12-14) — `rasta-api/internal/obs`: JSON request logs + `X-Request-Id` + `/metrics` p50/p95/p99 | P2 | M |
| 9.1 | "Creator-verified" / "verified" overstates | ✅ FAIR (framing) | P2 | S |

Nothing in the audit was found to be **false**. A few P0 labels are severity-inflated
because the data is public cultural information — leaking "full evidence" to free users is
a **billing/entitlement** problem, not a data breach; CORS only bites browser-side key use.

---

## ✅ Implemented — 2026-11-22 (the concrete P1 fixes)

All of the below are done, built and tested; see the fix notes in each section for detail.

| ID | What shipped | Where |
|----|--------------|-------|
| 1.1 | CORS now allows `X-API-Key` + `Authorization` through preflight | `rasta-api/cmd/api/main.go` |
| 1.3 | `computeTrust` clamps to `[0,1]` + guards `platforms==0`; regression test added | `rasta-api/internal/store/{store,store_test}.go` |
| 1.2 | `FullEvidence` gate enforced as a **teaser**: anon/free get every source (receipts) + the top source's `claims`; Pro gets all. `meta.full_evidence` flag added. Demo stays rich without a key; optional `KHOJ_API_KEY` unlocks all claims | `rasta-api/cmd/api/main.go`, `web/lib/khoj.ts` |
| 1.4 | `find_alias` is destination-scoped (joins POI's `destination_id`); stage6 passes `dest_id` | `pipeline/db.py`, `pipeline/stages/stage6_resolve.py` |
| 5.1 | Every Supabase read/write now checks `{ error }` and throws | `web/lib/billing.ts` |
| 5.2 / 5.3 | Webhook idempotency (dedup on `x-razorpay-event-id`) + ordering (skip stale events); new `webhook_events` table | `web/.../razorpay/webhook/route.ts`, `web/lib/billing.ts`, `supabase/migrations/20261122120000_webhook_events.sql` |
| 6.1 | Removed the literal dev admin password from the committed doc | `PROJECT_CONTEXT.md` |

**2.4 the AI evaluation framework — DONE (2026-12-05).** Built `evals/` against the real
pipeline functions (not reimplementations): (1) **resolution/dedup** — labeled same/different
name pairs through `normalize`+`similarity`+live thresholds; hard invariant is **zero false
auto-merges**, plus ≥65% same-pair catch by string (rest are alias-table cases); (2)
**scoring/trust sanity** — property checks on `stage8_score.score_poi` (monotonic in
corroboration, clamped, recency/sentiment/depth ordering, malformed-claim safety) + the
`computeTrust` invariants; (3) **gate** — `decide()` threshold logic (free) + the real
`classify()` confusion matrix under `--llm` (currently 12/12 = 1.0 accuracy). `run_evals.py`
is the one entrypoint (non-zero exit on regression); `.github/workflows/evals.yml` runs the
deterministic suite on every push/PR with slim deps (no DB/LLM/secrets). See `evals/README.md`.
Deliberately out of scope for now (needs hand-labeled gold transcripts): extraction
precision/recall — tracked as a follow-up. Still deferred: **3.1/4.1 error-vs-empty** (P2) and
the P2 tail (observability, honesty-relabel, integration/load tests).

**Deploy note (optional):** the gate is a **teaser** — anonymous visitors see every source
plus the top source's claims, so the demo looks good with **no key**. Setting `KHOJ_API_KEY`
(a no-user key minted at `enterprise`, which the billing webhook never touches because it
matches keys by `user_id`) is optional and just shows *every* source's claims on the demo.

**Anti-abuse for anonymous (asked 2026-11-22):** no hard IP-ban was built — the existing
per-IP rate limiter already covers it. Anonymous callers are bucketed by client IP
(`ip:<addr>`, resolved via `middleware.RealIP`/X-Forwarded-For so it's correct behind
Render) at **30/min + 200/day**, returning `429` over-limit. That's the right-sized
anti-bulk-extraction control; a persistent ban list is heavier than warranted (and the
real-world "IP block" is better offloaded to Cloudflare/edge if ever needed).

---

## P0 — none that are true security breaches

The audit's P0s (CORS, evidence gating) are real bugs but, given public data, they are
correctness/billing issues. They're folded into P1 below and done first anyway because
they're cheap.

---

## P1 — correctness, entitlement & money (do first; mostly small)

### 1.1 CORS blocks API-key headers — `rasta-api/cmd/api/main.go:~111`
- **Now:** `AllowedHeaders: ["Accept","Content-Type"]`.
- **Fix:** add `"X-API-Key"`, `"Authorization"`. Keep `AllowedOrigins: ["*"]` for the
  public read API (no cookies/credentials, so wildcard is fine).
- **Verify:** browser `fetch` with `X-API-Key` passes preflight; add a CORS test.

### 1.3 Negative trust score — `rasta-api/internal/store/store.go:~76`
- **Now:** `score := 0.70*breadth + 0.30*diversity` returned unclamped; `platforms=0`
  → `diversity = -0.5`. `clamp01` exists (~line 93) but is unused.
- **Fix:** `return clamp01(score)`. Also guard `diversity` to `max(0, platforms-1)`.
- **Verify:** unit test `platforms=0, sources=0 → 0.0`; score always in `[0,1]`.

### 1.2 "Full evidence" entitlement not enforced — `rasta-api/internal/store/store.go` (`GetPlace`) + handler
- **Now:** `Plan.FullEvidence` exists (pro/enterprise = true), docs advertise it, but
  `GetPlace` returns **all** evidence regardless of plan.
- **Fix:** thread the resolved `plan` into the place handler; when `!plan.FullEvidence`,
  cap/redact evidence (e.g. top-N sources, drop raw claim text / creator handles). Document
  exactly what free vs pro sees.
- **Verify:** table test per tier (anon/free vs pro/enterprise) asserting evidence shape.

### 1.4 Global alias resolution — `pipeline/stages/stage6_resolve.py:~171` + `pipeline/db.py:227`
- **Now:** `find_alias(conn, norm)` matches aliases across **all** destinations; exact-match
  is already destination-scoped, so there's an asymmetry.
- **Fix:** add `destination_id` to `find_alias` and the `entity_aliases` lookup; only resolve
  an alias within the same destination (or a null-dest global table used deliberately).
- **Verify:** a shared alias (e.g. "Lake Palace") in two cities resolves to the right one;
  backfill check for any existing cross-destination alias rows.

### 5.1 Unchecked Supabase mutations — `web/lib/billing.ts:~28,39,63`
- **Now:** `await supabaseAdmin().from("api_keys").update(...)` etc. never read `{error}`;
  Supabase-js doesn't throw, so a failed plan flip looks successful.
- **Fix:** capture `{ error }` on every write; throw/log on error so the webhook returns
  non-2xx and Razorpay retries.
- **Verify:** force an error (bad column) → caller observes failure.

### 5.2 / 5.3 Webhook idempotency + ordering — `web/app/api/razorpay/webhook/route.ts`
- **Now:** HMAC verified correctly, but no processed-event store and no ordering guard.
  Replays re-apply (mostly harmless state-set); **out-of-order** events can clobber (old
  "cancelled" after new "active").
- **Fix:** persist `event.id` (unique) in a `webhook_events` table; skip if already seen.
  Store the event timestamp on the subscription; ignore an event older than the current
  state. Return 200 on duplicates so Razorpay stops retrying.
- **Verify:** replay same payload → single effect; deliver stale event → no state change.

### 6.1 Committed dev admin password — `PROJECT_CONTEXT.md:~254`
- **Now:** literal `rasta-admin-2026` in a committed doc.
- **Fix:** replace with "(set locally in gitignored `.env`; never committed)"; rotate the
  actual value; add a secret-scan pre-commit (gitleaks) so it can't recur. (History scrub
  optional given it's a dev-only default, but rotate regardless.)

### 2.4 AI evaluation framework — **the résumé-maker** (`pipeline/eval/` new)
- **Now:** no labelled set, no precision/recall/F1 for extraction / claims / evidence
  attribution, no entity-resolution false-merge/false-split rate.
- **Fix (phased):**
  1. Hand-label ~100–300 sources (gold entities + claims).
  2. Metrics: extraction precision/recall/F1; claim-attribution accuracy; resolution
     false-merge & false-split rates; geocode hit-rate (already derivable).
  3. A `make eval` run that prints the scorecard; snapshot it in `README`.
  4. Prompt-regression harness (freeze inputs, diff outputs across prompt/model changes).
- **Why P1:** for an Applied-AI profile this is the single highest-signal gap; it converts
  "impressive demo" into "measured system." Biggest effort, highest payoff.

---

## P2 — robustness, honesty & docs

- ~~**2.1 merge scope**~~ ✅ **DONE (2026-12-14)** (`stage5_extract._merge`): added
  `_category_compatible` / `_entities_mergeable` — within-video dedup now also requires the
  entity_type/poi_category to agree, so a same-named restaurant and hotel never collapse; a
  blank type on either side stays compatible (chunk-overlap dupes still merge + union claims).
- ~~**2.2 model metadata**~~ ✅ **DONE (2026-12-14)**: `llm.chat_meta`/`chat_json_meta` return a
  `ChatResult` carrying the model the provider **actually** answered with (post-fallback),
  token usage and latency. Stage 5 aggregates these across chunks into
  `extraction_metadata.usage` (`model_used`, `fallback`, prompt/completion/total tokens,
  `latency_ms`) and `ExtractionResult.model` is now the real model, not `config.llm_model()`.
- ~~**2.3 output validation**~~ ✅ **DONE (2026-12-14)**: `pipeline/schema.py` —
  dependency-free coercing validator (no new Pydantic dep, same slim-deps rationale as evals).
  Clamps all confidences to `[0,1]`, prunes malformed claims, drops nameless entities, flags
  unknown enum values (and nulls fake `poi_category`), raises `SchemaError` only when there is
  no entities list. Runs in `stage5._call_extract`; summary stored in `extraction_metadata.validation`.
- ~~**2.6 / 6.4 prompt injection**~~ ✅ **DONE (2026-12-14)**: `_SYSTEM` now states everything
  between the TRANSCRIPT delimiters is untrusted data, never instructions; `_sanitize_transcript`
  redacts common hijack markers ("ignore previous instructions", role-switch, fake system/prompt
  tags) and defangs code fences before the call. Defense-in-depth on top of the system rule.

  All four are regression-locked by **`evals/eval_extraction.py`** (deterministic, in the CI gate).
- **2.7 / 2.8 / 9.1 terminology**: relabel across UI + docs — "trust" → "corroboration /
  source breadth"; "freshness" → "most recent source date"; drop "creator-verified" in favour
  of "source-attributed, multi-source." This is wording, not re-engineering.
- **3.1 / 4.1 error vs empty** (`web/lib/khoj.ts`): return a typed `{data|error}` (or throw)
  so pages can render an explicit "couldn't reach the API" state distinct from "no results."
- ~~**3.3 / 6.3 input validation**~~ ✅ **DONE (2026-11-28)** — `validateQuery` runs first on
  `/v1/places`, `/v1/cities`, `/v1/entities` and returns `400 invalid_parameter`: `sort`
  allow-list, `q` length cap (120), enum filters length+charset-capped, numeric filters
  bounded `[0,10000]`, `offset` ≤ 100000, `limit` ≥ 1. Defense-in-depth only — injection was
  already impossible (all values are bound `$N` params). `cmd/api/validate_test.go` covers it;
  ADR in `rasta-api/DECISIONS.md`. (NB: this is NOT the injection fix — injection was never
  open; the whole SQL layer is parameterized by construction, see `store.go:242`.)
- ~~**3.6 observability**~~ ✅ **DONE (2026-12-14)** (`rasta-api/internal/obs`): chi's text
  logger replaced by `obs.Logger` — one structured JSON line per request (`request_id`, method,
  path, status, bytes, `duration_ms`, ip, plan, ua), `X-Request-Id` echoed back, and an
  in-process latency recorder exposed at `GET /metrics` (requests_total, p50/p95/p99/max,
  2xx–5xx class counts). Fixed-size ring + cumulative counters (allocation-free per request, no
  external APM). ADR in `rasta-api/DECISIONS.md`; tested in `internal/obs/obs_test.go`.
- **7.1 stats drift**: DONE (2026-12-05). (1) Endpoint half — `/v1/stats` counts only
  `status='resolved'` sources, so `failed`/`gated`/`transcript_fetched` rows no longer inflate
  the public provenance number (see rasta-api `DECISIONS.md`). (2) Docs half — `scripts/report_stats.py`
  generates `STATS.md` (headline + by-type + by-platform + source funnel), read live from
  Postgres with a "generated, do not edit" banner; `ARCHITECTURE.md`, `PROJECT_CONTEXT.md` and
  `pipeline-spec.md` now link to STATS.md instead of restating counts, and the stale 8,136/870/1,454
  figures are gone. Regenerate after each consolidation.
- ~~**7.2 pipeline-spec**~~ ✅ **DONE (2026-12-14)**: `pipeline-spec.md` rewritten to v2.0 — the
  all-India, multi-source (YouTube/Wikipedia/blog/podcast/open-gov) pipeline with first-class
  cultural entity types, the Stage 5 hardening, multi-provider geocoding and the real scoring
  formula. The NCR/YouTube-only MVP body (Delhi cost estimates, places-only framing) is gone; the
  `## STAGE N` headers the stage docstrings reference are preserved. Points to STATS.md/ARCHITECTURE.md
  and the migrations for live counts and exact DDL instead of restating them.
- ~~**8.x testing**~~ ✅ **DONE (2026-12-14)**, in three layers:
  - **Unit** — Vitest over `web/lib/**` (35 tests, `npm test`) + the deterministic `evals/`
    suite over the Python pipeline (resolution/scoring/gate/extraction, in CI).
  - **E2e** — Playwright smokes in `web/e2e/` (`npm run e2e`): home + search flow and the
    developer portal, run against a deployed URL (no local env). Verified green against prod.
  - **Load** — `load/khoj-load.js` (k6) bursts the API and asserts the rate-limiter
    (`429`/`RateLimit-*`) and cache (`X-Cache`/`304`) hold; `load/README.md` has a vegeta
    one-liner too.
  - Go handlers/stores are covered by `rasta-api/**/*_test.go` (store, auth, cache, validate,
    obs). A DB-backed testcontainers integration layer for the handlers is the one remaining
    sliver — deliberately deferred (needs Docker in CI; the store layer is already unit-tested).

---

## P3 — nice-to-have / later

- SDK snippet + OpenAPI client generation (also M6).
- Custom domains, status page.
- Caching headers audit (stale-while-revalidate tuning).
- Admin tooling for review-queue triage.

---

## Suggested execution order

1. **Quick-correctness batch (hours):** 1.1 CORS · 1.3 clamp · 1.4 alias scope · 5.1
   mutation errors · 6.1 secret · 3.1/4.1 error state. All small, all directly answer audit
   P0/P1s. Ship as one PR per repo.
2. **Entitlement (half-day):** 1.2 evidence gating + tier tests.
3. **Webhook robustness (half-day):** 5.2/5.3 idempotency + ordering.
4. **The eval framework (1–2 weeks):** 2.4 — the headline investment.
5. **Honesty + docs pass:** terminology relabel, pipeline-spec rewrite, generated stats.
6. **Then** tests + observability (P2 tail), then P3.

> Deliberately **not** next: new sources / MCP / vector-DB. The highest-leverage work is
> proving the existing extraction, evidence and API are correct and measured.
