/**
 * Data shapes returned by the Khoj `/v1` API.
 *
 * These are copied (not imported) from the web client on purpose — the MCP server is a
 * standalone package with no Next.js coupling (see DESIGN.md D3). They mirror the live
 * API response bodies exactly; keep them in sync if the API's response shape changes.
 */

/** Corroboration summary attached to every entity. */
export interface Trust {
  sources: number;
  platforms: number;
  latest_source?: string | null;
  score: number;
}

/** Recency summary. `null` for enduring types (festivals, crafts) that don't decay. */
export interface Freshness {
  latest_source?: string | null;
  age_days?: number | null;
  score?: number | null;
  label?: string | null;
}

/** A compact entity row as returned by list endpoints (/v1/places, /v1/entities). */
export interface PlaceRow {
  slug: string;
  name: string;
  entity_type: string;
  category: string | null;
  city: string | null;
  country: string | null;
  lat: number | null;
  lng: number | null;
  sources: number;
  score: number;
  trust: Trust;
  freshness: Freshness | null;
  /** Present only on geo (near/bbox) queries. */
  distance_km?: number | null;
}

/** A single sourced claim within a piece of evidence. */
export interface Claim {
  field?: string | null;
  value: string;
  /** The supporting quote from the source (API field name is `evidence`). */
  evidence?: string | null;
  confidence?: number | null;
  timestamp_seconds?: number | null;
}

/** One source and the claims it supports. */
export interface Evidence {
  source: {
    platform: string;
    title: string;
    url: string;
    creator?: string | null;
    upload_date?: string | null;
  };
  stance?: string | null;
  strength?: number | null;
  confidence?: number | null;
  claims: Claim[];
}

/** Full entity detail as returned by /v1/places/{slug}. */
export interface PlaceDetail extends PlaceRow {
  evidence: Evidence[];
}

/** A destination row from /v1/cities. */
export interface City {
  slug: string;
  name: string;
  type: string; // country | state | city | region
  country: string | null;
  lat: number | null;
  lng: number | null;
  places: number;
}

/** Headline graph size from /v1/stats. */
export interface Stats {
  places: number;
  cities: number;
  sources: number;
  claims: number;
}

/** The `meta` block on list and detail responses. */
export interface Meta {
  count?: number;
  limit?: number;
  offset?: number;
  total?: number;
  next_cursor?: string | null;
  // detail / resolver meta
  ambiguous?: boolean;
  candidates?: Array<{ city: string; slug: string; name: string }>;
  resolved_city?: string | null;
  full_evidence?: boolean;
  evidence_count?: number;
  // ambiguous-city meta on list endpoints
  type?: string;
}

/** Standard API envelope. */
export interface Envelope<T> {
  data: T;
  meta?: Meta;
}
