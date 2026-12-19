# Load testing (audit 8.x)

A [k6](https://k6.io) script that proves the Khoj API's two burst-protection mechanisms
hold under concurrent load:

- **Rate limiter** — every response carries `RateLimit-Limit/Remaining/Reset`; a burst from
  one client IP trips `429` with `Retry-After` (anonymous tier = 30/min + 200/day, keyed
  tiers higher).
- **Response cache** — hot queries are served from Redis (`X-Cache: HIT`), and a conditional
  re-request (`If-None-Match`) returns `304 Not Modified`.

## Run

```bash
# install k6: https://k6.io/docs/get-started/installation/
k6 run load/khoj-load.js                          # anonymous burst vs prod
BASE_URL=http://localhost:8080 k6 run load/khoj-load.js
API_KEY=khoj_xxx k6 run load/khoj-load.js         # test a keyed (higher) tier
```

The run prints a summary: request count, 429s, 304s, cache-hit ratio, p95 latency, and a
`missing RL headers` count that **must be 0** (the headers are a plan contract).

## Workload profiles (`khoj-workloads.js`)

To publish **representative, reproducible latency numbers** (audit P2.2) rather than a single
burst figure, `khoj-workloads.js` runs four parallel scenarios and reports p95 per endpoint:

| Scenario | Path | What it measures |
|---|---|---|
| `detail_warm` | `/v1/places/{slug}?city=…` (fixed) | hot-query cache (HIT path) |
| `search_cold` | `/v1/places?q=…` (varied terms) | cold path, cache mostly MISS |
| `geo_near` | `/v1/places?near=lat,lng&radius=…` | haversine geo query |
| `list_page` | `/v1/places?city=…&cursor=…` | keyset pagination |

```bash
API_KEY=khoj_xxx k6 run load/khoj-workloads.js    # pro+ key (≥600/min) — concurrent load
```

### Free-tier latency (`khoj-latency.js`)

A **free** key (60/min) can't sustain concurrent load without tripping the limiter, so
`khoj-latency.js` **paces itself under the cap** — one request per iteration at ~40/min — and
reports a clean per-endpoint p50/p90/p95 over a few minutes. It's a single-client *latency
baseline*, not a concurrency p95 (that needs a pro+ key and `khoj-workloads.js`).

```bash
# get a free key from the developer portal (/developers/signup), then:
API_KEY=khoj_xxx k6 run load/khoj-latency.js                 # ~3 min
API_KEY=khoj_xxx RATE=40 DURATION=5m k6 run load/khoj-latency.js
```

If the summary shows any `429`s, lower `RATE` — you're over the free cap. Need a higher tier
for a real load run? `scripts/mint_api_key.sh pro you@example.com` prints the raw key + the
Supabase `INSERT` to activate it (it writes nothing itself).

Use a keyed tier so the latency reflects the service, not the throttle. The summary prints
p95 for detail/search/geo/list and the cache-hit ratio. **These scripts produce the numbers;
this repo intentionally does not check in fabricated results — run them in an authorized
environment and record what you measure.**

> Both scripts are **diagnostics, not CI gates** — they hit a live service (the burst one
> deliberately trips the limiter). Run against staging or with your own key; don't hammer prod.

## Vegeta alternative

For a quick fixed-rate probe without writing JS:

```bash
# 60 req/s for 10s against one hot query — watch the 429 ratio climb past the tier limit
echo "GET https://khoj-ibli.onrender.com/v1/places?city=jaipur&limit=10" \
  | vegeta attack -rate=60 -duration=10s -header="Accept: application/json" \
  | vegeta report
```
