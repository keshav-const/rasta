// Consumer-site data layer — this site DOGFOODS the public Khoj API (the Go service),
// not the database directly. Every page here fetches through these helpers, so the live
// site exercises the same endpoints a customer would. Server-only (used in RSC/Server
// Components); responses are cached ~60s so browse stays cheap.

const API_BASE = process.env.NEXT_PUBLIC_API_BASE ?? "https://khoj-ibli.onrender.com";

// Cap how long a page waits on the upstream API (audit P2.4). A hung/slow backend otherwise
// blocks the render indefinitely; on timeout the fetch aborts and is caught below, so the
// surface treats it as unreachable (an honest error state) rather than hanging.
const API_TIMEOUT_MS = 8000;
const withTimeout = () => AbortSignal.timeout(API_TIMEOUT_MS);

// This module is server-only, so a key here is never shipped to the browser. The API
// gates the FULL claim set behind Pro+, but anonymous callers still get a teaser (every
// source + the top source's claims), so the demo looks good WITHOUT a key. KHOJ_API_KEY
// is therefore OPTIONAL: set it (a no-user key minted at `enterprise`, which billing
// never touches) only if you want the demo to show every source's claims, not just the
// top one's. Unset -> the correct public teaser view.
function authHeaders(): Record<string, string> | undefined {
  const key = process.env.KHOJ_API_KEY;
  return key ? { "X-API-Key": key } : undefined;
}

export type Stats = { places: number; cities: number; sources: number; claims: number };

export type City = {
  slug: string;
  name: string;
  type: "city" | "region";
  country: string;
  lat: number | null;
  lng: number | null;
  places: number;
};

export type Trust = {
  sources: number;
  platforms: number;
  latest_source: string | null;
  score: number;
};
export type Freshness = { latest_source: string | null; age_days: number | null; score: number; label: string } | null;

export type Place = {
  slug: string;
  name: string;
  entity_type: string;
  category: string | null;
  city: string;
  country: string;
  lat: number | null;
  lng: number | null;
  /** "approximate" = placed at its city's centre, not its own location. Absent when exact. */
  geo_precision?: "approximate";
  sources: number;
  score: number;
  trust: Trust;
  freshness: Freshness;
  distance_km?: number;
};

export type Claim = {
  field?: string;
  value?: string;
  evidence?: string; // the supporting quote lifted from the source
  timestamp_seconds?: number | null; // where in the source (e.g. a video) the quote appears
  confidence?: number;
};
export type Evidence = {
  source: {
    platform: string; // youtube | wikipedia | blog | podcast | reddit
    title: string | null;
    url: string | null;
    creator: string | null;
    upload_date: string | null;
  };
  stance: string;
  strength: number | null;
  confidence: number | null;
  claims: Claim[];
};
export type PlaceDetail = Place & { evidence: Evidence[] };

type Envelope<T> = { data: T; meta?: Record<string, unknown> };

async function api<T>(path: string, revalidate = 60): Promise<T | null> {
  try {
    const r = await fetch(`${API_BASE}${path}`, { next: { revalidate }, headers: authHeaders(), signal: withTimeout() });
    if (!r.ok) return null;
    const j = (await r.json()) as Envelope<T>;
    return j.data;
  } catch {
    return null;
  }
}

/**
 * Typed result for callers that must tell "the API is unreachable" apart from "the query
 * genuinely has no results". The plain `api()` above collapses both into `null`, which made
 * pages render "no matches" during an outage (audit 3.1/4.1). Prefer this for user-facing
 * search/listing surfaces where that distinction changes the message shown.
 */
export type Result<T> = { ok: true; data: T } | { ok: false; error: "unreachable" };

async function apiResult<T>(path: string, revalidate = 60): Promise<Result<T>> {
  try {
    const r = await fetch(`${API_BASE}${path}`, { next: { revalidate }, headers: authHeaders(), signal: withTimeout() });
    if (!r.ok) return { ok: false, error: "unreachable" };
    const j = (await r.json()) as Envelope<T>;
    return { ok: true, data: j.data };
  } catch {
    return { ok: false, error: "unreachable" };
  }
}

/** Full envelope when the caller needs meta (e.g. total count for pagination). */
async function apiEnvelope<T>(path: string, revalidate = 60): Promise<Envelope<T> | null> {
  try {
    const r = await fetch(`${API_BASE}${path}`, { next: { revalidate }, headers: authHeaders(), signal: withTimeout() });
    if (!r.ok) return null;
    return (await r.json()) as Envelope<T>;
  } catch {
    return null;
  }
}

function qs(params: Record<string, string | number | undefined | null>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== "") p.set(k, String(v));
  }
  const s = p.toString();
  return s ? `?${s}` : "";
}

export const getStats = () => api<Stats>("/v1/stats", 60);

export function listCities(
  opts: { type?: "city" | "region"; q?: string; min_places?: number; limit?: number; offset?: number } = {},
) {
  return api<City[]>(`/v1/cities${qs({ ...opts })}`, 300);
}

export type PlaceQuery = {
  city?: string;
  type?: string;
  category?: string;
  q?: string;
  min_sources?: number;
  min_platforms?: number;
  sort?: "trust" | "freshness";
  near?: string;
  radius_km?: number;
  limit?: number;
  offset?: number;
  /** Opaque keyset cursor from a previous page's meta.next_cursor. */
  cursor?: string;
};

export function listPlaces(opts: PlaceQuery = {}) {
  return api<Place[]>(`/v1/places${qs({ ...opts })}`, 60);
}

export function listPlacesWithMeta(opts: PlaceQuery = {}) {
  return apiEnvelope<Place[]>(`/v1/places${qs({ ...opts })}`, 60);
}

// Pass `city` (the destination slug) when it's known so a slug shared across cities resolves
// to the right entity — slugs are unique only per destination (audit P0.3).
export const getPlace = (slug: string, city?: string) =>
  api<PlaceDetail>(
    `/v1/places/${encodeURIComponent(slug)}${city ? `?city=${encodeURIComponent(city)}` : ""}`,
    60,
  );

export const searchPlaces = (q: string, limit = 24) => listPlaces({ q, limit });

/** Like searchPlaces but distinguishes an API outage from a genuinely empty result set.
 *  Uncached (revalidate 0): a search should always reflect the live graph, and per-query
 *  60s caching otherwise shows stale counts right after a data/API change. */
export const searchPlacesResult = (q: string, limit = 24): Promise<Result<Place[]>> =>
  apiResult<Place[]>(`/v1/places${qs({ q, limit })}`, 0);

export { API_BASE };
