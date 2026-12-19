# Khoj API — measured performance (audit P2.2)

Real numbers from `load/khoj-workloads.js`. **Measured, not estimated.** Re-run the command
below to reproduce; update this file when the environment or dataset changes.

## Run — 2026-12-19

| Field | Value |
|---|---|
| Command | `API_KEY=… k6 run load/khoj-workloads.js` |
| Target | `https://khoj-ibli.onrender.com` (Render free tier — single small instance, spins down when idle) |
| Client | one laptop in India → US-hosted API (so latency **includes trans-continental network RTT + TLS**) |
| Key tier | pro (600/min) — so the rate limiter never engaged |
| Load | 4 scenarios in parallel, 3–5 VUs each, 30s |
| Dataset | live graph (see [STATS.md](../STATS.md)) |

### Latency by endpoint (ms)

| Endpoint | p50 | p90 | p95 | max |
|---|--:|--:|--:|--:|
| detail `/v1/places/{slug}` | 981 | 1199 | 1920 | 2204 |
| search `/v1/places?q=` | 976 | 1199 | 1607 | 1886 |
| geo `/v1/places?near=` | 978 | 1199 | 1502 | 1936 |
| list `/v1/places?city=&cursor=` | 979 | 1478 | 1618 | 1917 |

**Overall:** 460 requests @ 14.6 req/s · **0.00% failures** · **93.1% cache hit**.

### Single-client latency (no concurrency, same client)

A paced, one-at-a-time probe of the same endpoints (what one user feels):

| | Cache HIT | Cache MISS (DB path) |
|---|--:|--:|
| latency | ~0.80 s | ~1.50 s |

## Reading these honestly

- **The ~0.8 s floor is mostly the wire,** not the server: the client is in India and the API
  is on US-hosted Render. Server-side compute (per the API's own `/metrics` p50) is a small
  fraction of this; a client near the region, or server-timed numbers, would be much lower.
- **p95 climbs to ~1.5–1.9 s under 5 concurrent VUs** because the Render *free* tier is a single
  small instance — concurrent requests queue on limited CPU. This is a **hosting-tier** ceiling,
  not an application one; a provisioned instance would flatten the tail.
- **The cache earns its keep:** ~93% hit ratio, and HIT (~0.8 s) vs MISS (~1.5 s) is a clean ~2×.
- **Zero failures** across the run; the keyset pagination and geo paths hold under load.

## Not yet measured

- p99 / sustained soak (longer run), and throughput at higher VU counts on a **provisioned**
  instance (the free tier caps this run).
- Server-side latency isolated from network RTT (available live at `/metrics` → `routes`).

> Nothing here is fabricated. If you can't reproduce a number, treat it as stale and re-run.
