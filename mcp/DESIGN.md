# Khoj MCP Server — Engineering Design

> Status: **implemented** (phases 0–2 + 4). Shipped: all 6 tools, 2 resources, 2 prompts, the thin
> `/v1` client, output shaping, error mapping, unit + in-memory server tests, README and `mcp-ci`.
> Verified live against the production API. Phase 3 (hosted Streamable-HTTP transport) remains
> deferred per the locked v1 scope (stdio only). This document is the architectural plan for the
> MCP (Model Context Protocol) server that exposes the Khoj cultural-data graph to AI agents.
>
> **Decisions locked (2026-12-22):** v1 is **stdio only** (publish to npm; hosted HTTP deferred to
> a later phase) · **all 6 core tools** in the first build · package lives at **`mcp/` in this
> (ts) monorepo**. These confirm D1–D6 and §4 below.

---

## 1. Goal & motivation

Khoj's pitch is "a provenance-first cultural data API for India, **queryable by humans and by
AI agents**." Today the "by AI agents" half is aspirational — an agent would have to be hand-told
to call a REST API. **MCP makes it real:** any MCP-capable host (Claude Desktop, Claude Code,
other agents) can discover and call Khoj's capabilities natively, with typed schemas, and get
back **citable, source-backed** answers rather than anonymous facts.

This is the single highest-signal addition to the project: it demonstrates agent-native API
design, the current (2026) integration standard, for a small, well-bounded amount of code.

### Goals
- Expose Khoj's read surface (search, detail, geo, cities, traditions, stats) as MCP **tools**.
- Make **provenance first-class** in every response: trust score, source count/platforms, and —
  for detail — the actual claims with their source, quote and timestamp. An agent should be able
  to *cite* Khoj, not just repeat it.
- Work out-of-the-box with **Claude Desktop** (stdio) and be ready for a **hosted** (Streamable
  HTTP) deployment later.
- Respect the existing API's **auth, plans, rate limits and cache** — the MCP server is a client
  of `/v1`, not a second backend.

### Non-goals (v1)
- No write/mutation tools (the graph is read-only here; keeps blast radius ~zero).
- No direct database access (we go through `/v1`, so auth/caching/validation are not duplicated).
- No bundling of the paid full-evidence tier for free — the caller's own key sets their tier.

---

## 2. Where it sits (system context)

```
┌──────────────┐   MCP (stdio / Streamable HTTP)   ┌─────────────────┐   HTTPS /v1   ┌──────────────┐
│  MCP host    │ ───────────────────────────────▶ │  Khoj MCP server │ ───────────▶ │  Khoj Go API │
│ (Claude      │   tools / resources / prompts     │  (this package)  │   X-API-Key   │  (Render)    │
│  Desktop,    │ ◀─────────────────────────────── │                  │ ◀─────────── │  + Postgres  │
│  Code, agent)│   typed results w/ provenance     │                  │   JSON        │  + Redis     │
└──────────────┘                                   └─────────────────┘               └──────────────┘
```

The MCP server is a **thin, stateless adapter**: it translates MCP tool calls into `/v1` HTTP
requests, shapes the JSON for an agent's context budget, and maps errors. All data, auth, rate
limiting, caching and business logic stay in the Go API. This keeps the two layers decoupled and
means the MCP server inherits every future API improvement for free.

---

## 3. Key design decisions (ADR-style)

### D1 — Language/runtime: **TypeScript + `@modelcontextprotocol/sdk`**
- **Why:** the official MCP TS SDK is the most mature; `npx`-based distribution is the norm for
  MCP servers (zero-install for users); it matches the web stack; and it lets us reuse the data
  types already defined for the web client.
- **Rejected:** Go (matches the API language, but the MCP Go SDK is younger and we'd gain nothing
  since we talk to the API over HTTP, not in-process).

### D2 — Boundary: **HTTP client of `/v1`, NOT direct Postgres**
- **Why:** going through the API reuses auth/plan gating, rate limiting, the Redis cache, input
  validation and the collision-safe resolver (P0.3). Direct DB access would fork all of that.
- **Consequence:** one tool call = one HTTP round-trip (plus Render cold-start on first hit —
  mitigated by a warm-up ping on startup and honest "waking up" messaging).

### D3 — Own thin client, **don't import `web/lib/khoj.ts`**
- `lib/khoj.ts` is `server-only` and Next-coupled (`next:{revalidate}`). The MCP server ships its
  own ~60-line `khoj-client.ts` (fetch + envelope unwrap + timeout + typed errors). Shared *types*
  are copied into `mcp/src/types.ts` (small, stable). Clean separation, no Next dependency.

### D4 — Transport: **stdio first, Streamable HTTP second**
- **stdio** is what Claude Desktop/Code launch locally; it's the simplest and the demo target.
- **Streamable HTTP** (the current remote transport; SSE is deprecated) is a second entrypoint for
  a hosted, multi-tenant server. The server core is transport-agnostic; `index.ts` wires stdio,
  `http.ts` wires HTTP. Build stdio now; HTTP is a thin addition.

### D5 — Auth: **caller's key via env (stdio) / per-session (HTTP)**
- stdio: `KHOJ_API_KEY` env var, set in `claude_desktop_config.json`. Without a key the server
  still works at the **anonymous/free teaser** tier (every source + top source's claims) — useful
  by default, with full claims unlocked by a pro+ key. The key is **never logged**.
- HTTP (later): key passed per request/session header; the server is otherwise stateless.

### D6 — Read-only, provenance-always
- No mutation tools. Every tool result carries provenance (`trust`), and detail carries the
  claim-level source/quote/timestamp — this is the product's whole point and what makes an agent
  able to cite.

---

## 4. Tool catalog

Each tool: a stable name, an agent-facing description (this is what the model reads to decide when
to call it — it matters as much as the code), a **zod** input schema, the `/v1` endpoint it maps
to, and a shaped output. Defaults are tuned for an agent's context budget (small pages, compact
rows), with an opt-in `detail`.

| Tool | Maps to | Purpose |
|---|---|---|
| `search_places` | `GET /v1/places` | Find places/traditions by name, city, category, type, trust/freshness filters |
| `get_place` | `GET /v1/places/{slug}?city=` | Full detail for one entity **with its sources, claims, quotes, timestamps** |
| `find_nearby` | `GET /v1/places?near=&radius_km=` | Geo search around a lat/lng (or bbox) |
| `list_cities` | `GET /v1/cities` | Browse destinations (countries/states/cities/regions) by entity count |
| `list_traditions` | `GET /v1/entities?type=` | Cultural, non-place entities (festivals, crafts, cuisines, dances, sports) |
| `get_stats` | `GET /v1/stats` | Headline graph size — entities, cities, sources, claims |

### 4.1 `search_places`
```ts
input: {
  query?: string,                 // free-text name search (-> q)
  city?: string,                  // destination slug, e.g. "jaipur"
  country?: string,
  category?: string,              // poi_category, e.g. "temple", "restaurant"
  type?: string,                  // entity_type: poi | activity | festival | cuisine | craft | ...
  min_sources?: number,           // only well-corroborated entities
  min_platforms?: number,
  fresh_only?: boolean,           // drop stale (band-aware); ignores enduring types
  sort?: "trust" | "freshness",   // default: recommendation score
  limit?: number,                 // default 10, max 25 (context budget)
  cursor?: string,                // opaque keyset cursor from a previous page
}
output: {
  results: Array<{ name, slug, city, type, category, trust: {score, sources, platforms},
                   freshness?: label, lat?, lng? }>,  // compact rows
  next_cursor?: string,           // present if more pages exist
  note?: string,                  // e.g. "ambiguous city — specify one of: …" (from meta)
}
```

### 4.2 `get_place` — the provenance showcase
```ts
input: { slug: string, city?: string }   // city disambiguates slug collisions (P0.3)
output: {
  name, slug, city, country, type, category, lat?, lng?,
  trust: { score, sources, platforms, latest_source? },
  freshness?: { label, age_days? },
  facts: Array<{ field?, value }>,                         // deduped, original-language kept
  sources: Array<{ platform, title, url, creator?, upload_date?, stance,
                   claims: Array<{ field?, value, quote?, timestamp_seconds?, source_url? }> }>,
  teaser?: boolean,  // true when the caller's plan only returned the top source's claims
}
```
`get_place` is where the "receipts" live: each claim keeps its source URL, the supporting quote,
and (for video) the timestamp — so the agent can answer "according to <creator> at 12:04, …".

### 4.3 `find_nearby`
```ts
input: { lat: number, lng: number, radius_km?: number (default 10, max 50),
         type?: string, limit?: number }   // or bbox: [minLng,minLat,maxLng,maxLat]
output: { results: [... same compact row + distance_km ...], next_cursor? }
```

### 4.4 `list_cities`
```ts
input: { country?: string, type?: "country"|"state"|"city"|"region",
         query?: string, min_places?: number, limit?: number }
output: { cities: Array<{ name, slug, type, country, places }>, next_cursor? }
```

### 4.5 `list_traditions`
```ts
input: { type: "festival"|"cuisine"|"craft"|"performing_art"|"sport"|... (required),
         city?, country?, query?, min_sources?, sort?, limit?, cursor? }
output: { results: [... compact rows ...], next_cursor? }
```

### 4.6 `get_stats`
```ts
input: {}
output: { entities, cities, sources, claims, as_of: "live" }
```

---

## 5. Resources & prompts (beyond tools)

MCP has three primitives. Tools are model-invoked actions. We also use:

### Resources (app-controlled, URI-addressed context)
- `khoj://place/{city}/{slug}` — a place's full detail+provenance as a readable document, so a
  host can **attach** a place to the conversation context (not just call a tool).
- `khoj://stats` — current graph headline.
- These let a user/host pin Khoj data into context deterministically.

### Prompts (user-initiated templates)
- `cultural_trip` — "Plan a {days}-day culturally-rich trip to {city}" — a template that guides the
  model to call `search_places`/`list_traditions` and cite sources.
- `verify_claim` — "What does Khoj's sourced data say about {entity}, and who are the sources?" —
  steers toward `get_place` and provenance.

Prompts are optional polish; tools + resources are the core.

---

## 6. Cross-cutting concerns

### 6.1 Output shaping / token budget
Agents have limited context. Rules:
- List tools return **compact rows** (name, slug, city, type, trust score, one freshness label) —
  never full evidence. Default `limit` 10, hard max 25.
- `get_place` returns full evidence but caps sources (top N by trust) and claims per source; the
  `teaser` flag tells the agent when a pro key would reveal more.
- Numbers are rounded; nulls omitted. A `shape.ts` module centralises this.

### 6.2 Error mapping (`errors.ts`)
HTTP status → MCP tool error (returned as `isError` content with a clear message, never a thrown
stack):
| From API | Tool result |
|---|---|
| 400 invalid_parameter | "Invalid argument: <detail>" (surfaces the field) |
| 404 | "No such place/city." (and, for ambiguous slugs, the candidate list from `meta`) |
| 429 | "Rate limited — retry after <Retry-After>s." (plan-aware) |
| 5xx / timeout / network | "Khoj API is unreachable right now." (distinct from "no results") |
The free-tier teaser vs full is never an error — it sets the `teaser` flag.

### 6.3 Pagination
Keyset `cursor` passthrough: list tools accept `cursor` and return `next_cursor` from `meta`, so an
agent can page without offsets. Keeps pages small and deterministic.

### 6.4 Latency & cold start
Render free tier spins down. On startup the server fires one warm-up `GET /v1/stats` (non-blocking)
and the first user-facing cold call carries a one-line "the API is waking up" note. A hosted paid
instance removes this.

### 6.5 Logging/observability
stdio uses stdout for the protocol, so **all logs go to stderr** (structured lines: tool, duration,
status — **never the API key, never user PII**). The HTTP variant can add request IDs.

### 6.6 Security
- Read-only; no mutations. Input validated by zod before any HTTP call.
- API key read from env only; redacted everywhere; never echoed in errors or logs.
- No user identity/PII is sent to the API beyond the query itself.
- Respect upstream rate limits (surface 429, don't retry-storm).

---

## 7. Project structure

```
mcp/
  package.json            # name @khoj/mcp, bin: khoj-mcp, deps: @modelcontextprotocol/sdk, zod
  tsconfig.json
  README.md               # install + Claude Desktop config + examples
  DESIGN.md               # this document
  src/
    index.ts              # entrypoint — stdio transport
    http.ts               # entrypoint — Streamable HTTP (phase 3)
    server.ts             # builds McpServer, registers tools/resources/prompts
    khoj-client.ts        # thin typed HTTP client (envelope, auth, timeout, typed errors)
    types.ts              # Place, PlaceDetail, Evidence, Claim, Trust, Freshness, City, Stats
    shape.ts              # output shaping / token-budget helpers
    errors.ts             # HTTP -> MCP error mapping
    tools/
      search-places.ts
      get-place.ts
      find-nearby.ts
      list-cities.ts
      list-traditions.ts
      get-stats.ts
    resources/
      place.ts
      stats.ts
    prompts/
      cultural-trip.ts
      verify-claim.ts
  test/
    client.test.ts        # mocked fetch: envelope unwrap, auth header, timeout, error mapping
    tools.test.ts         # each tool handler against a mocked client (shape + error paths)
    integration.test.ts   # opt-in (KHOJ_MCP_LIVE=1): a few calls vs the real API
```

---

## 8. Configuration (how a user runs it)

`claude_desktop_config.json`:
```json
{
  "mcpServers": {
    "khoj": {
      "command": "npx",
      "args": ["-y", "@khoj/mcp"],
      "env": { "KHOJ_API_KEY": "khoj_xxx", "KHOJ_API_BASE": "https://khoj-ibli.onrender.com" }
    }
  }
}
```
`KHOJ_API_KEY` optional (teaser without it). `KHOJ_API_BASE` optional (defaults to prod).

---

## 9. Testing & validation

- **Unit:** `khoj-client.ts` (mock fetch → envelope unwrap, auth header present, timeout aborts to
  the unreachable error, each HTTP status → right MCP error) and each tool handler (shape + errors).
- **MCP Inspector:** manual run (`npx @modelcontextprotocol/inspector`) to exercise every tool.
- **Integration (opt-in):** `KHOJ_MCP_LIVE=1` hits the real API for a smoke of each tool.
- **CI:** a `mcp-ci` workflow (typecheck + unit) on `mcp/**`, mirroring `web-ci`.

---

## 10. Build plan (phases)

| Phase | Deliverable |
|---|---|
| **0 — Skeleton** | package scaffold, `khoj-client.ts`, `types.ts`, `get_stats` tool, stdio entrypoint; verify in MCP Inspector + Claude Desktop |
| **1 — Core tools** | `search_places`, `get_place`, `find_nearby`, `list_cities`, `list_traditions`; shaping + error mapping; unit tests |
| **2 — Resources & prompts** | `khoj://place/*`, `khoj://stats`; `cultural_trip`, `verify_claim` |
| **3 — Hosted transport** | `http.ts` Streamable HTTP entrypoint + Dockerfile for a multi-tenant deploy |
| **4 — Ship** | README, `mcp-ci` workflow, publish to npm, link from the main README + developer portal |

Phases 0–1 are the meaningful demo; 2–4 are polish/distribution.

---

## 11. Risks & tradeoffs

- **Cold start (free tier):** first call can take ~15s. Mitigated by warm-up + messaging; removed by
  a paid instance. Acceptable for a demo.
- **Extra hop latency:** MCP → API → DB vs MCP → DB. We accept it deliberately (D2) for the reuse of
  auth/cache/validation; the cache (93% hit) keeps most calls ~sub-second server-side.
- **Teaser confusion:** an agent might not realise more claims exist behind a pro key. The `teaser`
  flag + description text make this explicit.
- **Tool-description quality is load-bearing:** if descriptions are vague the model won't pick the
  right tool. We invest in crisp, example-rich descriptions and iterate with the Inspector.

---

## 12. Future extensions
- Write-path tools gated behind a privileged key (e.g. submit-a-source) — out of scope now.
- A `compare_entities` tool (trust/sources side-by-side).
- Response streaming for large detail payloads over HTTP.
- An eval harness that scores the agent's cited answers against the gold benchmark (ties into P1.7).
```
