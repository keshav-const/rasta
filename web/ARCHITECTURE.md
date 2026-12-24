# Khoj Developer Portal — architecture & Next.js guide

A narrative walkthrough of the **`web/` developer portal**: accounts, sessions, and API-key
management — what each piece does, the Next.js/React concepts behind it, and the *why this /
why not that* for every decision. Companion to the API-side docs:

- **This doc** = the portal (the thing developers log into).
- [`../rasta-api/ARCHITECTURE.md`](../../rasta-api/ARCHITECTURE.md) = the Go API that serves the data.
- [`../rasta-api/DECISIONS.md`](../../rasta-api/DECISIONS.md) = terse decision records (ADRs).

> ⚠️ **This is a modified Next.js** (16.2.x, React 19). APIs differ from stock Next — always read
> `node_modules/next/dist/docs/` before writing portal code (see `web/AGENTS.md`).

---

## 1. What the portal is, and the split with the API

The portal is the **control plane**; the Go service is the **data plane**.

```
Developer ──▶ web/ (Next.js, Vercel)          API client ──▶ rasta-api (Go, Render)
              · sign up / log in                             · validates X-API-Key
              · dashboard: create/revoke keys               · resolves key → PLAN
              · (M4) billing                                 · rate-limits, serves data
                    │ service_role (writes api_keys)              ▲ read-only (reads api_keys)
                    └──────────────▶ Supabase Postgres ◀──────────┘
```

**The load-bearing rule: the Go API never writes keys — the Next app does.** Issuance is a
*mutation* on accounts; serving is *read-only*. Keeping the two apart means the data plane holds
no write credentials for the key table and can't be made to mint keys, and the control plane
owns the one privileged credential (`service_role`) in the one place that already handles
accounts. See DECISIONS ADR "Key issuance lives in the Next app".

### The portal is the single developer front door (`/developers/*`)

A developer should never have to bounce between two domains. Everything developer-facing lives
under `/developers` on this app:

| Route | What it is |
|---|---|
| `/developers` | landing — what Khoj is, quickstart, CTAs into signup/docs/dashboard, + a pricing teaser |
| `/developers/docs` | the API reference (Scalar), rendered from the live OpenAPI spec |
| `/developers/pricing` | **public** pricing page (no auth) — the 3 plan cards + FAQ |
| `/developers/signup` · `/login` | account auth |
| `/developers/dashboard` | keys + usage + billing (plan cards with live Razorpay checkout) |

**Pricing is public; checkout is not.** `PricingPlans` (`app/developers/_components/PricingPlans.tsx`,
a server component — no checkout) renders the plan cards from `lib/plans.ts` on both the public
`/developers/pricing` page and the landing teaser. Its buttons only **navigate**: a signed-out
visitor goes to `/developers/signup`; a signed-in visitor sees a "Current plan" badge on their plan
and "Manage in dashboard" on the others. The actual Razorpay checkout stays in the session-bound
`BillingPanel` on the dashboard, so there's exactly one place that can take a payment.

**Docs are rendered here but authored in the API.** The Go service generates its OpenAPI spec
from handler annotations (swaggo) and serves it at `/swagger/doc.json`. `/developers/docs` is a
tiny **route handler** (`route.ts`, not a React page) that returns a standalone HTML page loading
**Scalar** (pinned, from jsDelivr) pointed at that live spec URL. So:

- **Single source of truth** — the docs can't drift from the API; they *are* the API's spec.
- **No React/hydration fight** — Scalar owns the DOM in its own HTML document, isolated from the
  app's React tree (that's why it's a `route.ts`, not a `page.tsx`; the two can't coexist in one
  segment anyway).
- **It works cross-origin** because the API sets `Access-Control-Allow-Origin: *` on the spec (and
  on `/v1`), so Scalar's "try it" calls the live API straight from the browser.

The API's own `/swagger/` UI stays up as the raw/backup view; the portal is the primary surface.

**The landing is interactive.** `/developers` shows live graph stats (fetched from `/v1/stats`) and
an **in-page explorer** (`_components/LiveExplorer.tsx`, client) that calls the real API with no
signup. It has **two modes** so the graph's range is obvious: **By city** (`?city=`) for physical
places, and **By theme** (`?type=cultural|festival|cuisine|dish|sport`) to surface the cultural
breadth — Kathakali, Holi, Kalaripayattu, etc. Each card carries a **type badge** (so "Butter
Chicken" reads as a Dish, a festival as a Festival), the **trust** meter (source/platform counts)
and a **freshness** pill, plus the exact request URL + copyable `curl`. Both modes filter to
`min_sources=2`, so only corroborated entities show. Explorer cards also render a **`📍 mapped`
chip** (with the coordinate in its tooltip) whenever the entity is geocoded, surfacing the geo
capability live. The docs intro itself
is authored in the Go spec's `info.description` (markdown: auth, plans/rate-limits, trust/freshness,
pagination), so Scalar renders a real getting-started, not just an endpoint dump.

**Use-case reel + capability surface.** Below the explorer, `_components/UseCases.tsx` (client) is a
self-playing reel of **five real product integrations**, each rendered as a short **animated demo
clip** inside an app-window frame (traffic-light chrome, a faux URL, a "REC" dot and a video-style
scrubber). The scenes are pure CSS/SVG keyframe motion — no video files: a recommender ranks cards
with trust bars filling (TasteTrail/Qloo framing), a map drops geocoded pins near a point, a chatbot
streams a cited answer (LLM/RAG grounding via `/v1/places/{slug}`), a discovery UI switches culture
filters, and a trust layer rejects single-source claims with a strike-out. Each slide remounts so its
animation replays; the reel auto-advances (9s, pause-on-hover, tab/dot nav) and honours
`prefers-reduced-motion`. The
landing then lists the **full capability surface** (`CAPABILITIES` in `page.tsx`) — provenance,
freshness, cultural graph, **geo+maps (badged "New")**, fuzzy search, receipts, taxonomy, keyset
pagination, keys/plans/rate-limits, ETag caching, OpenAPI, the response envelope — so a developer sees
everything the live API offers today. Facts/counts here are kept in sync with `/v1/stats`.

---

## 1a. The consumer site (M5) — dogfoods the live API

The public India-wide site at `/` is the API's own showcase: **every page fetches through the Go
API**, not the database. All calls go through one typed client, `lib/khoj.ts` (`getStats`,
`listCities`, `listPlaces`, `getPlace`, `searchPlaces`), server-side with ~60s `revalidate`, so the
live site exercises the exact endpoints a customer would (visible in the Network tab).

Routes:
| route | what it does |
|---|---|
| `/` | India-wide home: live `/v1/stats`, "Most corroborated" (`sort=trust&min_sources=2`), culture themes, destination grid (`/v1/cities`), search box |
| `/city/[slug]` | a destination's entities (`/v1/places?city=`), filterable by type (Places / culture themes) |
| `/explore` | **faceted catalogue** over `/v1/places`: kind, place category, destination, corroboration (`min_sources`), sort, name search — every facet a URL param (see §1b) |
| `/search?q=` | typo-tolerant search (`/v1/places?q=`) |
| `/poi/[slug]` | one entity (`/v1/places/{slug}`): trust strip, a **keyless Leaflet/OSM map** from the geocoded `lat/lng`, and **"the receipts"** — every source, all platforms |
| `/map` (+ homepage "Atlas") | India-wide density map of every geocoded entity — **from a snapshot**, see §1b |
| `/compare?e=slug@city` | up to 3 entities side by side, **live** from `/v1/places/{slug}`: corroboration, sources, source mix, freshness, distance, quoted claims, and **shared sources** (documents citing 2+ of them). Entry point: "Compare ⇄" on every POI page |
| `/provenance` | corroboration charts (sources/entity, platforms/entity, share by kind, source mix) — **from a snapshot**, see §1b |

Two things this milestone fixed vs. the old NCR build: it now reads from the **API** (was direct
Supabase), and the POI page shows **all source platforms**. The old page keyed evidence by
`sources.video_id`, silently dropping blog/Wikipedia/podcast sources; the new page renders the API's
`evidence[].source.{platform,url,creator}` for every type (`_components/PoiMap.tsx` draws the map;
`_components/EntityCard.tsx` is the shared browse card; `lib/display.ts` holds the shared labels).
Branding is unified to **Khoj** and the site header links into `/developers`.

---

## 1b. Graph-wide views: snapshots, facets, and the museum look

**Snapshots (the one exception to "every page goes through the API").** Two views need the
*whole* graph at once: the India map (every geocoded entity) and the provenance charts
(aggregates over every entity's evidence). The API can't serve either cheaply — `/v1/places`
hard-caps at 100 rows/page (12k+ points = 120+ requests per view) and `/v1/stats` returns four
totals. So both are **static JSON snapshots written at consolidation time** by the pipeline:

| snapshot | writer | read by | shape |
|---|---|---|---|
| `public/data/poi-points.json` | `scripts/export_map_points.py` | `IndiaMap.tsx` (client `fetch`, lazy) | `{points:[{n,s,c,t,k,la,lo,src,sc}]}` ≈1 MB |
| `data/provenance.json` | `scripts/export_provenance.py` | `/provenance` (build-time `import`) | breakdowns, a few KB |
| `data/state-coverage.json` | `scripts/export_state_coverage.py` | `/map` "By state" (build-time `import`) | per-state counts + pre-projected SVG paths, ~85 KB |
| `data/hero-atlas.json` | `scripts/export_map_points.py` | homepage hero (`HeroAtlas.tsx`, build-time `import`) | 0.32° grid cells inside the official boundary: `[col,row,entities,corroborated]`, ~35 KB |

Both are regenerated after every expansion wave (`scripts/run_wave.sh`) and show their
`generated_at`. Per-entity truth still comes live from the API; a snapshot is only ever a
graph-wide summary. Decision record: `rasta-api/DECISIONS.md` "Graph-wide site views read
build-time snapshots".

**Faceted Explore.** Facets are plain links and a GET form — no client JS, every view is a
shareable URL. Changing any facet drops the paging position. Paging mirrors the API exactly
(verified live): the default sort returns a keyset `meta.next_cursor`; `sort=trust|freshness`
return **no cursor** and page by `offset`, so Explore switches mode per sort (a full page ⇒
"Next"). `category` applies only to Places.

**Map** (`_components/IndiaMap.tsx`): Leaflet canvas renderer, one `circleMarker` per point
(radius ∝ √sources, vermilion when 2+ sources), filter chips from `MAP_FILTERS` in
`lib/display.ts`, a "2+ sources only" toggle, click → `/poi/{slug}`. Basemap is keyless OSM tiles
toned to paper with a CSS filter (`.khoj-atlas-tiles`) — CARTO now watermarks keyless requests.

**Provenance charts** (`_components/BarRows.tsx`) follow the dataviz method: *emphasis* form
(accent = corroborated, gray = single-source) instead of a categorical palette; accent
`#ea4e1b` validated at 3.53:1 on `paper-card`; the sub-3:1 gray is relieved by printed figures
on every row + a "View as table" twin; tooltip on hover **and** keyboard focus; bars drop under
their label on narrow screens. The site is light-only, so there is no dark palette to validate.
The page states the honest headline — most entities are still single-sourced.

**State coverage choropleth** (`_components/StateMap.tsx`, on `/map`). The graph has no state
field (destinations are flat, addresses empty), so `export_state_coverage.py` assigns each
geocoded entity to a state by pure-Python point-in-polygon against DataMeet's 36 state/UT
polygons (CC BY 4.0, current post-2019 layer; see `scripts/data/README.md`), snapping points
≤0.15° offshore to the nearest coast and reporting what it couldn't place. It ships shapes as
pre-projected SVG paths (equirectangular × cos 22°), so the map is a plain SVG — no Leaflet,
no tiles. Two metrics behind one toggle: entity count and share with 2+ sources (states under
20 entities are shown as "too few to rate" instead of a noisy %). Colour is a single-hue
vermilion ramp in 5 classes built in OKLCH and validated as an ordinal ramp on `paper-card`
(light end 2.05:1). Hover/focus tooltip, click/Enter selects a state (top destinations →
`/city/{slug}`), plus an all-states table view. Shapes are labelled as simplified and indicative.

**Compare** (`app/compare/page.tsx`, pure logic in `lib/compare.ts` + tests). Slugs are unique
only per destination, so refs are `slug@city` in repeated `?e=` params (parsed defensively:
invalid/duplicate refs dropped, max 3). Server-rendered with no client JS — add via a GET search
form, remove via links — so every comparison is a shareable URL. Shared sources match on
normalised URL (distinct pages can share a generic site title, so a short URL hint is shown);
scraped titles are entity-decoded. A semantic `<table>` (`th scope=row/col`), fixed layout with
sticky row labels that the entity columns scroll under on narrow screens. Claims shown are what
the API returns to the site's key — keyless that's the public teaser (top source's claims).

**Museum / gallery direction.** Light paper hero whose picture is the graph itself, not stock
photography. `HeroAtlas.tsx` draws India as a halftone: one dot per 0.32° grid cell of the
official boundary (`data/hero-atlas.json`), sized by how many entities fall in the cell, ink for
places and vermilion where 3+ are corroborated; empty cells keep a faint dot so the country's
shape reads. It is server-rendered SVG (no image files, no client JS for the map). On top,
`HeroReceipt.tsx` pins a till "receipt" to a real place: the homepage takes the five
best-corroborated geocoded places from `/v1/places?sort=trust&min_sources=2`, fetches each one's
evidence, and prints its sources as line items, one short quote, and the source/platform counts
— the headline's "with receipts", literally. The receipt deals through them every 6.5s (paused
on hover/focus; reduced motion: no auto-advance, no print/ping animation), links to the place,
and its pin and dashed leader share the atlas's viewBox. Phones stack the receipt under the map.
The fanned photo plates it replaced read as generic tourism. Small-caps section eyebrows
(`.eyebrow`), a serif-italic accent (`.serif-accent`) used once per headline, hairline rules.
The dark photo backdrop and gradient blobs were removed from the homepage.

---

## 2. Identity: Supabase Auth + a signed-cookie session

Two layers, deliberately separated:

- **Account store = Supabase Auth** (`auth.users`). Signup uses the **service-role admin** client
  (`lib/supabase.ts` → `admin.auth.admin.createUser`, `email_confirm: true` so no mail infra is
  needed). Login uses the **anon** client (`lib/devauth.ts` → `supabaseAuthClient().auth
  .signInWithPassword`) — password verification must run with the public key, never the admin one.
- **Session = our own signed cookie**, not Supabase's session. `lib/devauth.ts` mints a
  `dev_session` cookie carrying `{ sub, email, exp }`, signed with `ADMIN_SESSION_SECRET` via
  `signPayload`/`verifyPayload` (HMAC-SHA256, Web Crypto — see `lib/auth.ts`).

**Why our own cookie and not Supabase's session tokens?**
- It's **Edge-safe and dependency-free** to verify: pure Web Crypto, so middleware and server
  actions can check it without a network call to Supabase on every request.
- It reuses the exact primitive the admin gate already uses (`signPayload`), so there's one
  signing story in the codebase, not two.
- We only need *identity* (`sub` + `email`), not Supabase's full session/refresh machinery. The
  cookie is `httpOnly`, `sameSite=lax`, `secure` in prod, 7-day expiry.

`readDevSession()` is the single choke point: it verifies the signature **and** the expiry, fails
closed to `null`, and every protected surface calls it. The dashboard page redirects to
`/developers/login` when it returns `null`.

---

## 3. API keys — the format contract (why a key minted in TS works in Go)

A key is issued by **TypeScript** (`lib/apikey.ts`) but validated by **Go** (`rasta-api/internal
/auth`). There's no shared library — they agree by implementing the **same format exactly**:

```
raw    = "khoj_" + 24 random bytes as lowercase hex   (53 chars)   ← shown to the user ONCE
hash   = sha256(raw) as lowercase hex                              ← the only thing stored
prefix = raw[:14]  = "khoj_" + 9 hex chars                         ← shown in the dashboard list
```

`crypto.getRandomValues` + `crypto.subtle.digest("SHA-256", …)` in TS produce byte-for-byte what
Go's `crypto/rand` + `crypto/sha256` + `hex.EncodeToString` produce. **We only ever store the
hash**, so a database leak can't be replayed against the API, and the raw key is unrecoverable
after creation — hence the one-time reveal in the UI.

> Verified end-to-end: a key minted by `lib/apikey.ts`, inserted into `api_keys`, authenticates
> on the live API as its plan (`x-plan: pro`, `ratelimit-limit: 600`); revoking it → `401`.

**Why store only the hash (not encrypt the key)?** We never need to show the key again, so there's
no reason to be able to decrypt it. A one-way hash is strictly safer than reversible encryption —
there's no key-encryption-key to leak. This is the same reason passwords are hashed, not encrypted.

---

## 4. Key lifecycle — create, list, revoke

All three live in `app/developers/actions.ts` as **Server Actions** (`"use server"`), driven by the
`KeyManager` client component (`app/developers/dashboard/_components/KeyManager.tsx`).

- **Create** (`createKey`) — mints a key, inserts `{ user_id, owner_email, name, key_hash,
  key_prefix, plan:'free', scopes:[] }` via `supabaseAdmin()`, and **returns the raw key once** to
  the client. `useActionState` carries that return value into `KeyReveal`, which shows it with a
  copy button and a ready-to-run `curl`. After that render the raw key exists nowhere.
  - Self-serve keys are **`free` plan**. Paid plans attach to the *account* (not the key) in M4 via
    Razorpay; keys then inherit the account's plan.
  - A **per-developer cap** (`MAX_ACTIVE_KEYS = 10`, counted scoped to `user_id`) stops unbounded
    key minting — an abuse/blast-radius control.
- **List** — the dashboard **server component** reads the developer's keys scoped to `user_id`,
  selecting only safe columns (**never `key_hash`**). It's `force-dynamic`, so the list is always
  fresh on load.
- **Revoke** (`revokeKey`) — a **soft delete**: sets `revoked_at = now()`. The key stops
  authenticating *immediately* because the Go lookup index is **partial on `revoked_at is null`**.
  We keep the row for audit/usage history rather than hard-deleting.

Both mutations call `revalidatePath('/developers/dashboard')` so the re-rendered list ships in the
**same HTTP response** as the action (the Next single-roundtrip model).

## 4a. Usage view (M3 inc 3)

The dashboard shows how much each key is being used. The counting happens **on the API**, the
display happens here:

- **The Go API records usage.** On every authenticated request it does a fire-and-forget upsert
  into `api_usage(api_key_id, day, requests)` — one row per key per day — and stamps
  `last_used_at`, in one round-trip (`RecordKeyUsage`, see API ADR-019). Day is bucketed in
  **UTC** so it matches the dashboard. Keyless (anonymous) calls have no key id, so they aren't
  attributed to anyone.
- **The dashboard reads + aggregates.** `page.tsx` fetches the last 30 days of `api_usage` for the
  developer's own key ids (the table has no `user_id`, so we scope by the key ids we just read).
  `lib/usage.ts` is a **pure** aggregator: it folds the rows into `{ today, last7, last30, spark[14] }`
  per key and an account summary. `KeyManager` renders the summary stats, per-key counts, and a tiny
  14-day SVG sparkline.

**Why count on the API and not here?** The API is the only thing that sees requests. **Why a daily
upsert and not an event row per request?** One row per key per day is tiny, durable, and already the
shape the view needs — no roll-up job, no unbounded log. It's a usage *meter*, not billing-grade
accounting (that tightens in M4). **Why UTC in both places?** `lib/usage.ts` computes day windows
with `toISOString()` (UTC); the API buckets with `(now() at time zone 'utc')::date` — so a request
and its dashboard bucket never land on different calendar days because of a server timezone.

## 4b. Billing & the paywall (M4 — Razorpay)

Plans (Free/Pro/Enterprise) are sold here; the Go API enforces them **unchanged**. The trick:
the API already reads a key's `plan` column fresh on every request (no cache), so **flipping a
user to Pro is just stamping `api_keys.plan='pro'`** for their keys — no API deploy, effective on
the next call.

- **Two ways to buy Pro** (user picks at checkout): **recurring** (a Razorpay Subscription that
  auto-renews) or **one-time** (a single Razorpay Order — any card, no e-mandate — that unlocks Pro
  for `ONE_TIME_DAYS`, then lapses). Recurring lives in `subscriptions`; one-time in `payments`.
- **`subscriptions` / `payments` tables** = source of truth + audit. A user's effective plan
  (`lib/billing.ts getUserPlanState`) = `pro` if they have an active subscription (no expiry) OR a
  paid one-time purchase still inside its window (expiry = that date), else `free`.
- **Upgrade** (`billing/actions.ts startUpgrade(mode)`): recurring → `createSubscription`; one-time →
  `createOrder` (`lib/razorpay.ts`). Either records the intent against the user (`notes.user_id` ties
  them together) and returns what **Checkout.js** needs. `BillingPanel` (client) opens checkout with a
  `subscription_id` or an `order_id`. The browser flow only *starts* payment — it never grants the plan.
- **One-time expiry** is stamped onto the key (`api_keys.plan_expires_at`) and enforced by the **Go
  API** (treats an elapsed expiry as Free, per-request, no cron). Recurring keys leave it NULL.
- **The webhook is the only thing that grants a plan** (`app/api/razorpay/webhook/route.ts`): it
  verifies `X-Razorpay-Signature` = HMAC-SHA256(raw body, webhook secret) — so a client can't forge
  an upgrade — then `applySubscriptionEvent` updates the row and stamps the user's keys (`pro` on
  activate/charge, `free` on cancel/complete). A `payment.captured` event runs `applyOneTimePlan`
  instead, stamping `plan='pro'` + a 30-day `plan_expires_at`. `createKey` reads `getUserPlanState`, so
  a Pro user's new keys are born Pro and carry the same expiry.
- **Inert until configured**: `razorpayConfigured()` gates the UI and actions, so before keys are
  added the dashboard just shows "Billing coming soon" and nothing errors. Test→live = swap keys.
- **Minimal Go change**: recurring billing needs none (it's `plan`-column-driven). One-time added a
  single per-request **expiry check** in the API (treat an elapsed `plan_expires_at` as Free) — see
  the API's DECISIONS.md. The control plane (Next) still owns every write.

### Security: a Server Action is a public POST endpoint

This is the subtle, important part. Rendering a form only on an authenticated page is **not** a
security boundary — the action's POST route is reachable by anyone. So every action:

1. **Derives identity from the session** (`readDevSession()`), never from form data.
2. **Scopes every query to `user_id`.** `revokeKey` matches `id = ? AND user_id = session.sub` — a
   developer can't revoke someone else's key by POSTing an arbitrary `id`. (The client supplies
   *which* key; ownership is re-checked server-side — "take only the change, derive identity from
   the session.")
3. **Never returns secrets** beyond the one-time raw key on the create path.

---

## 5. File map

```
web/
  lib/
    auth.ts         # Web Crypto HMAC: signPayload/verifyPayload, toB64Url (Edge-safe)
    devauth.ts      # dev_session cookie: createDevSessionToken, readDevSession, supabaseAuthClient (anon)
    supabase.ts     # supabaseAdmin() — service_role client (server-only)
    apikey.ts       # mintApiKey() — the khoj_ key format (MUST match Go)
    usage.ts        # pure: aggregate api_usage rows → per-key totals + 14-day sparkline
    khoj.ts         # consumer-site API client (dogfoods the Go API): getStats/listCities/listPlaces/getPlace/searchPlaces
    display.ts      # shared UI labels: type labels, platform badges, culture themes
    compare.ts      # pure: slug@city refs, haversine, shared sources, title/url helpers
  app/                                # the consumer site (M5) — dogfoods the API
    page.tsx                          # home: stats + most-corroborated + themes + destinations + search
    city/[slug]/page.tsx              # a destination's entities, filterable by type
    explore/page.tsx                  # faceted catalogue (kind/category/destination/corroboration/sort/q)
    search/page.tsx                   # typo-tolerant search
    poi/[slug]/page.tsx               # one entity: trust + Leaflet map + multi-platform receipts
    map/page.tsx                      # full-page India map
    provenance/page.tsx               # corroboration charts from data/provenance.json
    compare/page.tsx                  # side-by-side entities (live API) + shared sources
    _components/EntityCard.tsx        # shared browse card → /poi/{slug}
    _components/PoiMap.tsx            # client: keyless Leaflet + OSM tiles from lat/lng
    _components/IndiaMap.tsx          # client: India-wide density map from public/data/poi-points.json
    _components/BarRows.tsx           # client: accessible bar/meter rows + tooltip + table view
    _components/StateMap.tsx          # client: SVG state choropleth from data/state-coverage.json
    _components/HeroAtlas.tsx         # server: hero halftone map of India from data/hero-atlas.json
    _components/HeroReceipt.tsx       # client: source "receipt" pinned to a real place on the atlas
    _components/site-header.tsx       # Khoj brand, links into /explore /map /provenance /search /developers
  data/provenance.json                # snapshot (scripts/export_provenance.py)
  data/state-coverage.json            # snapshot (scripts/export_state_coverage.py)
  data/hero-atlas.json                # snapshot (scripts/export_map_points.py)
  public/data/poi-points.json         # snapshot (scripts/export_map_points.py)
  app/developers/
    page.tsx                        # landing — live stats + explorer + use-case reel + capability grid + CTAs
    _components/LiveExplorer.tsx    # client: calls the live API, renders trust/freshness/📍mapped, shows curl
    _components/UseCases.tsx        # client: self-playing reel of 5 real product integrations (no video assets)
    docs/route.ts                   # API reference: standalone HTML loading Scalar on the live spec
    actions.ts                      # signup/login/logout + createKey/revokeKey (Server Actions)
    login/ signup/ page.tsx         # auth forms
    dashboard/page.tsx              # protected; reads the user's keys + usage → KeyManager
    dashboard/_components/KeyManager.tsx   # client: usage summary, create form, reveal, per-key usage + revoke
    dashboard/_components/BillingPanel.tsx # client: plan cards, Razorpay Checkout upgrade, cancel
    billing/actions.ts              # startUpgrade / cancelPro (Server Actions)
  app/api/razorpay/webhook/route.ts # signed webhook — the only path that grants/revokes a plan
  lib/plans.ts                      # plan catalog (display mirror of the API's enforced limits)
  lib/razorpay.ts                   # Razorpay REST client + webhook signature verify (no SDK)
  lib/billing.ts                    # getUserPlan / applyPlanToKeys / applySubscriptionEvent
```

---

## 6. Environment

| Var | Used by | Purpose |
|---|---|---|
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | `supabaseAdmin()` | account + key writes (bypasses RLS) |
| `SUPABASE_ANON_KEY` (fallback `NEXT_PUBLIC_SUPABASE_ANON_KEY`) | `supabaseAuthClient()` | password login — server-only; non-public name so a Sensitive-marked var isn't withheld from the build inline |
| `ADMIN_SESSION_SECRET` | `devauth.ts` | HMAC signing of the `dev_session` cookie |
| `NEXT_PUBLIC_API_BASE` | `KeyManager` | base URL in the sample `curl` (default `https://khoj-ibli.onrender.com`) |

---

## 7. Gotchas

- **Modified Next.js** — read `node_modules/next/dist/docs/` first; conventions differ from stock.
- **Server Actions are untrusted entry points** — auth + ownership-scope inside every one (§4).
- **`revalidatePath` before `redirect`** — `redirect` throws, so code after it doesn't run.
- **Never select `key_hash` into the client** — the dashboard query lists safe columns only.
- **The key format is a contract with Go** — changing `lib/apikey.ts` means changing
  `rasta-api/internal/auth` in lockstep, or keys won't validate.
- **Leaflet 1.9 tiles use `mix-blend-mode: plus-lighter`** — over a filtered/paper background
  that drew a visible rectangular seam across India. Override needs higher specificity than
  Leaflet's own rule (`.leaflet-container .khoj-atlas-tiles img.leaflet-tile`), because
  Leaflet's CSS loads later.
- **Dev-server CSS HMR can miss `globals.css` edits** — if a new rule isn't applied, check the
  computed style, then restart `npm run dev` before debugging further.
- **`trust`/`freshness` sorts return no cursor** — page them by `offset` (§1b).
- **Freshness labels are band-aware** — the API keeps monuments/parks "fresh" for 730 days and
  food/stays/shops for 180, so "fresh · 711 days old" is correct but reads as a contradiction.
  Always render via `describeFreshness()` (`lib/display.ts`): "Current — newest source is 1.9 years
  old; monuments, parks and museums count as current for 2 years".
- **Never hard-code graph counts in copy.** The developers page said "12,000+ entities" and
  "8,100+ places" while `/v1/stats` served 15,517. Derive them from stats with `atLeast()`
  (`lib/display.ts`, rounds down: 15,517 → "15,500+") and fall back to count-free wording.
