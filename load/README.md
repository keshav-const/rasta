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

> This is a **diagnostic, not a CI gate** — it hits a live service and deliberately trips the
> limiter. Run it against staging or with your own key; don't hammer prod.

## Vegeta alternative

For a quick fixed-rate probe without writing JS:

```bash
# 60 req/s for 10s against one hot query — watch the 429 ratio climb past the tier limit
echo "GET https://khoj-ibli.onrender.com/v1/places?city=jaipur&limit=10" \
  | vegeta attack -rate=60 -duration=10s -header="Accept: application/json" \
  | vegeta report
```
