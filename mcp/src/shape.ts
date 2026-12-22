/**
 * Output shaping / token-budget helpers (DESIGN.md §6.1).
 *
 * Agents have limited context, so list tools return compact rows and `get_place` caps its
 * evidence. Numbers are rounded; nulls omitted. Centralised here so every tool is consistent.
 */
import type { City, Claim, Meta, PlaceDetail, PlaceRow } from "./types.js";

/** Hard caps so a single tool result can never blow an agent's context budget. */
export const MAX_SOURCES_IN_DETAIL = 8;
export const MAX_CLAIMS_PER_SOURCE = 8;

const round = (n: number, dp = 2): number => {
  const f = 10 ** dp;
  return Math.round(n * f) / f;
};

/** Drop null/undefined/empty-string keys so the JSON an agent reads stays lean. */
function compact<T extends Record<string, unknown>>(obj: T): Partial<T> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === null || v === undefined || v === "") continue;
    out[k] = v;
  }
  return out as Partial<T>;
}

export interface CompactRow {
  name: string;
  slug: string;
  city?: string;
  country?: string;
  type: string;
  category?: string;
  trust: { score: number; sources: number; platforms: number };
  freshness?: string;
  lat?: number;
  lng?: number;
  distance_km?: number;
}

/** A compact row for list tools (search_places, find_nearby, list_traditions). */
export function compactRow(p: PlaceRow): CompactRow {
  return compact({
    name: p.name,
    slug: p.slug,
    city: p.city ?? undefined,
    country: p.country ?? undefined,
    type: p.entity_type,
    category: p.category ?? undefined,
    trust: {
      score: round(p.trust?.score ?? 0),
      sources: p.trust?.sources ?? p.sources ?? 0,
      platforms: p.trust?.platforms ?? 0,
    },
    freshness: p.freshness?.label ?? undefined,
    lat: p.lat ?? undefined,
    lng: p.lng ?? undefined,
    distance_km: p.distance_km != null ? round(p.distance_km, 1) : undefined,
  }) as CompactRow;
}

export function compactCity(c: City) {
  return compact({
    name: c.name,
    slug: c.slug,
    type: c.type,
    country: c.country ?? undefined,
    places: c.places,
  });
}

/** Note surfaced from list `meta` (ambiguous city, resolved city). */
export function listNote(meta?: Meta): string | undefined {
  if (!meta) return undefined;
  if (meta.ambiguous && Array.isArray(meta.candidates) && meta.candidates.length) {
    const names = meta.candidates.map((c) => c.city).join(", ");
    return `Ambiguous location — matched several: ${names}. Pass one as \`city\` to disambiguate.`;
  }
  if (meta.resolved_city) return `Resolved location to "${meta.resolved_city}".`;
  return undefined;
}

export interface ShapedDetail {
  name: string;
  slug: string;
  city?: string;
  country?: string;
  type: string;
  category?: string;
  lat?: number;
  lng?: number;
  trust: { score: number; sources: number; platforms: number; latest_source?: string };
  freshness?: { label?: string; age_days?: number };
  facts: Array<{ field?: string; value: string }>;
  sources: Array<{
    platform: string;
    title: string;
    url: string;
    creator?: string;
    upload_date?: string;
    stance?: string;
    claims: Array<{ field?: string; value: string; quote?: string; timestamp_seconds?: number }>;
  }>;
  teaser: boolean;
}

/**
 * Shape a full place detail for an agent: keep provenance (source URL, quote, timestamp) but
 * cap sources/claims and dedupe facts. `teaser` is true when the caller's plan returned only
 * partial evidence (meta.full_evidence === false).
 */
export function shapeDetail(detail: PlaceDetail, meta?: Meta): ShapedDetail {
  const evidence = Array.isArray(detail.evidence) ? detail.evidence : [];

  // Sources ordered by strength desc, capped.
  const sorted = [...evidence].sort((a, b) => (b.strength ?? 0) - (a.strength ?? 0));
  const cappedSources = sorted.slice(0, MAX_SOURCES_IN_DETAIL);

  // Deduped facts across all evidence (field+value), original language preserved.
  const seen = new Set<string>();
  const facts: Array<{ field?: string; value: string }> = [];
  for (const ev of evidence) {
    for (const cl of ev.claims ?? []) {
      const key = `${cl.field ?? ""}=${cl.value}`;
      if (seen.has(key)) continue;
      seen.add(key);
      facts.push(compact({ field: cl.field ?? undefined, value: cl.value }) as { field?: string; value: string });
    }
  }

  const sources = cappedSources.map((ev) => {
    const claims = (ev.claims ?? []).slice(0, MAX_CLAIMS_PER_SOURCE).map((cl: Claim) =>
      compact({
        field: cl.field ?? undefined,
        value: cl.value,
        quote: cl.evidence ?? undefined,
        timestamp_seconds: cl.timestamp_seconds ?? undefined,
      }),
    );
    return compact({
      platform: ev.source.platform,
      title: ev.source.title,
      url: ev.source.url,
      creator: ev.source.creator ?? undefined,
      upload_date: ev.source.upload_date ?? undefined,
      stance: ev.stance ?? undefined,
      claims,
    });
  });

  const teaser = meta?.full_evidence === false;

  return compact({
    name: detail.name,
    slug: detail.slug,
    city: detail.city ?? undefined,
    country: detail.country ?? undefined,
    type: detail.entity_type,
    category: detail.category ?? undefined,
    lat: detail.lat ?? undefined,
    lng: detail.lng ?? undefined,
    trust: compact({
      score: round(detail.trust?.score ?? 0),
      sources: detail.trust?.sources ?? 0,
      platforms: detail.trust?.platforms ?? 0,
      latest_source: detail.trust?.latest_source ?? undefined,
    }),
    freshness: detail.freshness
      ? compact({ label: detail.freshness.label ?? undefined, age_days: detail.freshness.age_days ?? undefined })
      : undefined,
    facts,
    sources,
    teaser,
  }) as ShapedDetail;
}

/** Serialize a tool payload compactly for the text content block. */
export function toText(payload: unknown): string {
  return JSON.stringify(payload, null, 2);
}
