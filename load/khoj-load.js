/**
 * Khoj API load test (audit 8.x) — proves the two burst-protection mechanisms hold:
 *
 *   1. RATE LIMITER: every response carries RateLimit-* headers, and a burst from one
 *      client IP eventually gets 429s (anonymous tier = 30/min + 200/day). We assert the
 *      headers are always present and that 429s, when they happen, carry Retry-After.
 *   2. RESPONSE CACHE: a repeated hot query is served from Redis with X-Cache: HIT, and a
 *      conditional re-request (If-None-Match) returns 304 Not Modified. We measure the
 *      cache-hit ratio and that conditional requests short-circuit.
 *
 * Run (needs k6 — https://k6.io/docs/get-started/installation/):
 *
 *   k6 run load/khoj-load.js                              # default: anonymous burst vs prod
 *   BASE_URL=http://localhost:8080 k6 run load/khoj-load.js
 *   API_KEY=khoj_xxx k6 run load/khoj-load.js             # test a keyed (higher) tier
 *
 * This is a diagnostic, not a CI gate — it hits a live service and deliberately trips the
 * limiter, so run it against staging/your own key, not to hammer prod.
 */
import http from "k6/http";
import { check } from "k6";
import { Counter, Rate } from "k6/metrics";

const BASE_URL = __ENV.BASE_URL || "https://khoj-ibli.onrender.com";
const API_KEY = __ENV.API_KEY || "";

const rateLimited = new Counter("rate_limited_429");
const cacheHits = new Rate("cache_hit_ratio");
const notModified = new Counter("not_modified_304");
const missingRLHeaders = new Counter("missing_ratelimit_headers");

export const options = {
  scenarios: {
    // A sharp burst from one source to exercise the per-IP limiter + the hot-query cache.
    burst: {
      executor: "ramping-vus",
      startVUs: 0,
      stages: [
        { duration: "15s", target: 20 }, // ramp up
        { duration: "30s", target: 50 }, // sustained burst (trips the limiter)
        { duration: "15s", target: 0 },  // ramp down
      ],
      gracefulStop: "5s",
    },
  },
  thresholds: {
    // Non-429 responses should be quick (cache + keyset pagination). Generous for cold hobby tiers.
    http_req_duration: ["p(95)<1500"],
    // The limiter must engage under this burst OR we're keyed high enough not to — either way
    // the RateLimit-* headers must never be missing.
    missing_ratelimit_headers: ["count==0"],
  },
};

const CITIES = ["jaipur", "kochi", "udaipur", "varanasi", "shillong"];

function headers(extra) {
  const h = { Accept: "application/json" };
  if (API_KEY) h["X-API-Key"] = API_KEY;
  return Object.assign(h, extra || {});
}

export default function () {
  // A small fixed set of queries so the cache has something hot to serve.
  const city = CITIES[Math.floor(Math.random() * CITIES.length)];
  const url = `${BASE_URL}/v1/places?city=${city}&limit=10`;

  const res = http.get(url, { headers: headers() });

  // --- rate-limit contract ---
  const hasRL =
    res.headers["Ratelimit-Limit"] !== undefined &&
    res.headers["Ratelimit-Remaining"] !== undefined;
  if (!hasRL) missingRLHeaders.add(1);

  if (res.status === 429) {
    rateLimited.add(1);
    check(res, {
      "429 carries Retry-After": (r) => r.headers["Retry-After"] !== undefined,
    });
    return; // backed off; don't probe the cache on a throttled response
  }

  check(res, {
    "200 OK": (r) => r.status === 200,
    "envelope has data": (r) => {
      try {
        return Array.isArray(JSON.parse(r.body).data);
      } catch {
        return false;
      }
    },
    "RateLimit headers present": () => hasRL,
  });

  // --- cache contract: record hit ratio, then re-request conditionally for a 304 ---
  cacheHits.add(res.headers["X-Cache"] === "HIT");
  const etag = res.headers["Etag"];
  if (etag) {
    const cond = http.get(url, { headers: headers({ "If-None-Match": etag }) });
    if (cond.status === 304) notModified.add(1);
    check(cond, {
      "conditional request is 304 or 200": (r) => r.status === 304 || r.status === 200,
    });
  }
}

export function handleSummary(data) {
  const m = data.metrics;
  const val = (name, field = "count") => (m[name] ? m[name].values[field] : 0);
  const lines = [
    "",
    "── Khoj load summary ─────────────────────────────",
    `requests:            ${val("http_reqs")}`,
    `429 (rate limited):  ${val("rate_limited_429")}`,
    `304 (not modified):  ${val("not_modified_304")}`,
    `cache hit ratio:     ${(val("cache_hit_ratio", "rate") * 100).toFixed(1)}%`,
    `missing RL headers:  ${val("missing_ratelimit_headers")}  (must be 0)`,
    `p95 latency (ms):    ${(m.http_req_duration?.values["p(95)"] || 0).toFixed(0)}`,
    "──────────────────────────────────────────────────",
    "",
  ];
  return { stdout: lines.join("\n") };
}
