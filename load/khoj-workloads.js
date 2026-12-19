/**
 * Khoj API workload profiles (audit P2.2) — measures representative read paths so you can
 * publish REAL, reproducible latency numbers from an authorized run. This is the measurement
 * harness only; it fabricates nothing. Run it against staging or your own keyed tier and read
 * the per-scenario p95 the summary prints.
 *
 * Scenarios (each tagged so k6 reports them separately):
 *   - detail_warm : repeated GET /v1/places/{slug}?city=…  → exercises the hot-query cache (HIT)
 *   - search_cold : GET /v1/places?q=… with VARIED terms   → mostly cache MISS (cold path)
 *   - geo_near    : GET /v1/places?near=lat,lng&radius=…    → haversine geo path
 *   - list_page   : GET /v1/places?city=…&cursor=…         → keyset pagination
 *
 * Run (needs k6 — https://k6.io/docs/get-started/installation/):
 *   k6 run load/khoj-workloads.js
 *   BASE_URL=http://localhost:8080 API_KEY=khoj_xxx k6 run load/khoj-workloads.js
 *
 * A keyed tier avoids tripping the anonymous limiter, so the latency reflects the service,
 * not the throttle. Diagnostic, not a CI gate.
 */
import http from "k6/http";
import { check } from "k6";
import { Trend, Rate } from "k6/metrics";

const BASE_URL = __ENV.BASE_URL || "https://khoj-ibli.onrender.com";
const API_KEY = __ENV.API_KEY || "";

// Per-endpoint latency trends (p95 reported per scenario via tags, plus these explicit ones).
const tDetail = new Trend("lat_detail_ms", true);
const tSearch = new Trend("lat_search_ms", true);
const tGeo = new Trend("lat_geo_ms", true);
const tList = new Trend("lat_list_ms", true);
const cacheHit = new Rate("cache_hit_ratio");

function headers() {
  const h = { Accept: "application/json" };
  if (API_KEY) h["X-API-Key"] = API_KEY;
  return h;
}

const CITIES = ["jaipur", "kochi", "udaipur", "varanasi", "shillong"];
// Varied search terms so the search scenario stays mostly uncached (cold path).
const TERMS = ["fort", "temple", "lake", "palace", "market", "cafe", "ghat", "bazaar", "step well", "monastery"];
// A few representative geo anchors (lat,lng) across India.
const GEO = [
  { lat: 26.9124, lng: 75.7873 }, // Jaipur
  { lat: 9.9312, lng: 76.2673 }, // Kochi
  { lat: 25.3176, lng: 82.9739 }, // Varanasi
];

const pick = (a) => a[Math.floor(Math.random() * a.length)];

export const options = {
  // Include p99 in Trend summaries (k6's default omits it).
  summaryTrendStats: ["med", "p(90)", "p(95)", "p(99)", "max", "avg"],
  scenarios: {
    detail_warm: {
      executor: "constant-vus",
      vus: 5,
      duration: "30s",
      exec: "detailWarm",
      tags: { workload: "detail_warm" },
    },
    search_cold: {
      executor: "constant-vus",
      vus: 5,
      duration: "30s",
      exec: "searchCold",
      tags: { workload: "search_cold" },
    },
    geo_near: {
      executor: "constant-vus",
      vus: 3,
      duration: "30s",
      exec: "geoNear",
      tags: { workload: "geo_near" },
    },
    list_page: {
      executor: "constant-vus",
      vus: 3,
      duration: "30s",
      exec: "listPage",
      tags: { workload: "list_page" },
    },
  },
  thresholds: {
    // Honest, generous ceilings for a cold hobby tier; tighten for a provisioned run.
    "lat_detail_ms": ["p(95)<1200"],
    "lat_search_ms": ["p(95)<1800"],
    "lat_geo_ms": ["p(95)<1800"],
    "lat_list_ms": ["p(95)<1500"],
  },
};

function okEnvelope(res) {
  return check(res, {
    "status 200": (r) => r.status === 200,
    "has data array": (r) => {
      try {
        return Array.isArray(JSON.parse(r.body).data);
      } catch {
        return false;
      }
    },
  });
}

// Repeatedly fetch the SAME small set of detail pages so the cache warms (HIT ratio ~1).
export function detailWarm() {
  const city = CITIES[0]; // fixed → hot
  // First discover one slug for this city, then hit its detail page repeatedly.
  const list = http.get(`${BASE_URL}/v1/places?city=${city}&limit=1`, { headers: headers() });
  let slug = "";
  try {
    slug = (JSON.parse(list.body).data[0] || {}).slug || "";
  } catch {
    slug = "";
  }
  if (!slug) return;
  const res = http.get(`${BASE_URL}/v1/places/${slug}?city=${city}`, { headers: headers() });
  tDetail.add(res.timings.duration);
  cacheHit.add(res.headers["X-Cache"] === "HIT");
  okEnvelope(res);
}

// Varied search terms → cold path (cache mostly misses).
export function searchCold() {
  const res = http.get(`${BASE_URL}/v1/places?q=${encodeURIComponent(pick(TERMS))}&limit=10`, {
    headers: headers(),
  });
  tSearch.add(res.timings.duration);
  okEnvelope(res);
}

// Radius search around representative anchors.
export function geoNear() {
  const g = pick(GEO);
  const res = http.get(`${BASE_URL}/v1/places?near=${g.lat},${g.lng}&radius=25&limit=10`, {
    headers: headers(),
  });
  tGeo.add(res.timings.duration);
  okEnvelope(res);
}

// Keyset pagination: first page, then follow the cursor once.
export function listPage() {
  const city = pick(CITIES);
  const first = http.get(`${BASE_URL}/v1/places?city=${city}&limit=10`, { headers: headers() });
  tList.add(first.timings.duration);
  if (!okEnvelope(first)) return;
  let cursor = "";
  try {
    cursor = (JSON.parse(first.body).meta || {}).next_cursor || "";
  } catch {
    cursor = "";
  }
  if (cursor) {
    const next = http.get(`${BASE_URL}/v1/places?city=${city}&limit=10&cursor=${encodeURIComponent(cursor)}`, {
      headers: headers(),
    });
    tList.add(next.timings.duration);
    okEnvelope(next);
  }
}

export function handleSummary(data) {
  const m = data.metrics;
  const v = (name, k) => (m[name] ? (m[name].values[k] || 0) : 0);
  const row = (name, label) =>
    `${label.padEnd(8)} ${v(name, "med").toFixed(0).padStart(6)} ${v(name, "p(90)").toFixed(0).padStart(6)} ` +
    `${v(name, "p(95)").toFixed(0).padStart(6)} ${v(name, "p(99)").toFixed(0).padStart(6)} ${v(name, "max").toFixed(0).padStart(6)}`;
  const reqs = m.http_reqs?.values || {};
  const fail = (m.http_req_failed?.values?.rate || 0) * 100;
  const cache = (m.cache_hit_ratio?.values?.rate || 0) * 100;
  const lines = [
    "",
    "── Khoj workload summary (latency ms) ────────────",
    `endpoint    p50    p90    p95    p99    max`,
    row("lat_detail_ms", "detail"),
    row("lat_search_ms", "search"),
    row("lat_geo_ms", "geo"),
    row("lat_list_ms", "list"),
    "──────────────────────────────────────────────────",
    `requests: ${(reqs.count || 0).toFixed(0)} @ ${(reqs.rate || 0).toFixed(1)}/s   ` +
      `failures: ${fail.toFixed(2)}%   cache hit: ${cache.toFixed(1)}%`,
    "──────────────────────────────────────────────────",
    "",
  ];
  return { stdout: lines.join("\n") };
}
