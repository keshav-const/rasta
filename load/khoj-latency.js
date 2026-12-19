/**
 * Khoj API latency profile for a FREE-TIER key (audit P2.2).
 *
 * The free plan allows 60 req/min. Concurrency-based load (khoj-workloads.js) blows past that
 * and you end up measuring the rate limiter, not the service. This script instead PACES itself
 * well under the cap — one request per iteration at ~40/min — so every request is served and
 * you get a clean per-endpoint latency distribution (p50/p90/p95) over a few minutes.
 *
 * It is a single-client LATENCY baseline, not a concurrency p95-under-load (that needs a pro+
 * key and khoj-workloads.js). It fabricates nothing — publish exactly what it prints.
 *
 * Run (needs k6):
 *   API_KEY=khoj_xxx k6 run load/khoj-latency.js            # ~3 min, default 40 req/min
 *   API_KEY=khoj_xxx RATE=40 DURATION=5m k6 run load/khoj-latency.js
 *   BASE_URL=http://localhost:8080 API_KEY=khoj_xxx k6 run load/khoj-latency.js
 */
import http from "k6/http";
import { check } from "k6";
import { Trend, Rate } from "k6/metrics";

const BASE_URL = __ENV.BASE_URL || "https://khoj-ibli.onrender.com";
const API_KEY = __ENV.API_KEY || "";
const RATE = parseInt(__ENV.RATE || "40", 10); // requests/min — keep < 60 for free tier
const DURATION = __ENV.DURATION || "3m";

const tDetail = new Trend("lat_detail_ms", true);
const tList = new Trend("lat_list_ms", true);
const tSearch = new Trend("lat_search_ms", true);
const tGeo = new Trend("lat_geo_ms", true);
const cacheHit = new Rate("cache_hit_ratio");
const throttled = new Rate("throttled_429");

function headers() {
  const h = { Accept: "application/json" };
  if (API_KEY) h["X-API-Key"] = API_KEY;
  return h;
}

const CITIES = ["jaipur", "udaipur", "varanasi", "kochi", "shillong"];
const TERMS = ["fort", "temple", "lake", "palace", "market", "ghat", "bazaar", "cafe"];
const GEO = [
  { lat: 26.9124, lng: 75.7873 },
  { lat: 9.9312, lng: 76.2673 },
  { lat: 25.3176, lng: 82.9739 },
];
const pick = (a, i) => a[i % a.length];

export const options = {
  scenarios: {
    paced: {
      executor: "constant-arrival-rate",
      rate: RATE,
      timeUnit: "1m",
      duration: DURATION,
      preAllocatedVUs: 2,
      maxVUs: 2,
    },
  },
  thresholds: {
    // Generous ceilings for a cold hobby tier + client RTT; tighten to taste.
    "lat_detail_ms": ["p(95)<2000"],
    "lat_list_ms": ["p(95)<2000"],
    "lat_search_ms": ["p(95)<2500"],
    "lat_geo_ms": ["p(95)<2500"],
    "throttled_429": ["rate<0.02"], // if this fires, lower RATE — you're over the free cap
  },
};

// Discover one real slug+city once, so the detail probe hits a live entity.
export function setup() {
  const r = http.get(`${BASE_URL}/v1/places?city=jaipur&limit=1`, { headers: headers() });
  let slug = "";
  try {
    slug = (JSON.parse(r.body).data[0] || {}).slug || "";
  } catch {
    slug = "";
  }
  return { slug, city: "jaipur" };
}

// One request per iteration, round-robined across the four read paths.
export default function (data) {
  const i = __ITER;
  const which = i % 4;
  let res;
  if (which === 0 && data.slug) {
    res = http.get(`${BASE_URL}/v1/places/${data.slug}?city=${data.city}`, { headers: headers() });
    tDetail.add(res.timings.duration);
  } else if (which === 1) {
    res = http.get(`${BASE_URL}/v1/places?city=${pick(CITIES, i)}&limit=10`, { headers: headers() });
    tList.add(res.timings.duration);
  } else if (which === 2) {
    // vary the term so some requests miss the cache (cold DB path)
    res = http.get(`${BASE_URL}/v1/places?q=${pick(TERMS, i)}${i}&limit=10`, { headers: headers() });
    tSearch.add(res.timings.duration);
  } else {
    const g = pick(GEO, i);
    res = http.get(`${BASE_URL}/v1/places?near=${g.lat},${g.lng}&radius=25&limit=10`, { headers: headers() });
    tGeo.add(res.timings.duration);
  }
  throttled.add(res.status === 429);
  if (res.status !== 429) {
    cacheHit.add(res.headers["X-Cache"] === "HIT");
    check(res, { "status 200": (r) => r.status === 200 });
  }
}

export function handleSummary(data) {
  const m = data.metrics;
  const q = (name, p) => (m[name] ? (m[name].values[p] || 0).toFixed(0) : "n/a");
  const lines = [
    "",
    "── Khoj latency baseline (free tier, paced) ──────",
    `               p50     p90     p95`,
    `detail      ${q("lat_detail_ms", "med").padStart(5)}   ${q("lat_detail_ms", "p(90)").padStart(5)}   ${q("lat_detail_ms", "p(95)").padStart(5)}`,
    `list        ${q("lat_list_ms", "med").padStart(5)}   ${q("lat_list_ms", "p(90)").padStart(5)}   ${q("lat_list_ms", "p(95)").padStart(5)}`,
    `search      ${q("lat_search_ms", "med").padStart(5)}   ${q("lat_search_ms", "p(90)").padStart(5)}   ${q("lat_search_ms", "p(95)").padStart(5)}`,
    `geo         ${q("lat_geo_ms", "med").padStart(5)}   ${q("lat_geo_ms", "p(90)").padStart(5)}   ${q("lat_geo_ms", "p(95)").padStart(5)}`,
    `cache hit ratio: ${((m.cache_hit_ratio?.values.rate || 0) * 100).toFixed(1)}%   ` +
      `429s: ${((m.throttled_429?.values.rate || 0) * 100).toFixed(1)}%  (should be ~0)`,
    "──────────────────────────────────────────────────",
    "note: single-client baseline incl. network RTT — not concurrency p95.",
    "",
  ];
  return { stdout: lines.join("\n") };
}
