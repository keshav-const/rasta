// Pure helpers for /compare (side-by-side entities). Kept free of React/fetch so they're
// unit-tested in compare.test.ts.
import type { Evidence, PlaceDetail } from "@/lib/khoj";

export const MAX_COMPARE = 3;

/** An entity reference. Slugs are only unique within a destination, so refs carry the city. */
export type EntityRef = { slug: string; city?: string };

const SLUG = /^[a-z0-9][a-z0-9-]{0,120}$/;

/** "hawa-mahal@jaipur" → {slug, city}. Invalid input → null (never throws on user input). */
export function parseRef(raw: string): EntityRef | null {
  const [slug = "", city, ...rest] = raw.trim().toLowerCase().split("@");
  if (rest.length || !SLUG.test(slug)) return null;
  if (city !== undefined && !SLUG.test(city)) return null;
  return city ? { slug, city } : { slug };
}

export const refKey = (r: EntityRef) => (r.city ? `${r.slug}@${r.city}` : r.slug);

/** Parse ?e= (string or repeated) into at most MAX_COMPARE unique, valid refs, in order. */
export function parseRefs(param: string | string[] | undefined): EntityRef[] {
  const raw = (Array.isArray(param) ? param : param ? [param] : []).flatMap((p) => p.split(","));
  const out: EntityRef[] = [];
  const seen = new Set<string>();
  for (const r of raw) {
    const ref = parseRef(r);
    if (!ref || seen.has(refKey(ref))) continue;
    seen.add(refKey(ref));
    out.push(ref);
    if (out.length === MAX_COMPARE) break;
  }
  return out;
}

/** /compare URL for a list of refs (repeated ?e= params). */
export function compareHref(refs: EntityRef[], extra: Record<string, string> = {}): string {
  const p = new URLSearchParams();
  for (const r of refs) p.append("e", refKey(r));
  for (const [k, v] of Object.entries(extra)) if (v) p.set(k, v);
  const s = p.toString();
  return s ? `/compare?${s}` : "/compare";
}

/** Great-circle distance in km. */
export function haversineKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Identity of a source document across entities: its URL, else platform+title. */
const sourceId = (e: Evidence) =>
  e.source.url ? e.source.url.replace(/[?#].*$/, "").replace(/\/$/, "").toLowerCase() : `${e.source.platform}:${e.source.title ?? ""}`;

export type SharedSource = { source: Evidence["source"]; entities: number[] };

/** Source documents that cite two or more of the compared entities (index into `places`). */
export function sharedSources(places: (PlaceDetail | null)[]): SharedSource[] {
  const by = new Map<string, SharedSource>();
  places.forEach((p, i) => {
    for (const e of p?.evidence ?? []) {
      const id = sourceId(e);
      const cur = by.get(id) ?? { source: e.source, entities: [] };
      if (!cur.entities.includes(i)) cur.entities.push(i);
      by.set(id, cur);
    }
  });
  return [...by.values()].filter((s) => s.entities.length >= 2).sort((a, b) => b.entities.length - a.entities.length);
}

/** Decode the few HTML entities that leak into scraped titles ("First Timer&#039;s"). */
export function decodeEntities(s: string): string {
  return s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

/** "www.tourmyindia.com/…/durga-puja.html" — tells apart pages that share a generic site title. */
export function shortUrl(url: string | null): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    const segs = u.pathname.split("/").filter(Boolean);
    const host = u.hostname.replace(/^www\./, "");
    if (!segs.length) return host;
    return segs.length > 1 ? `${host}/…/${segs[segs.length - 1]}` : `${host}/${segs[0]}`;
  } catch {
    return null;
  }
}

/** Source count per platform, most first. */
export function platformCounts(p: PlaceDetail): [string, number][] {
  const c = new Map<string, number>();
  for (const e of p.evidence ?? []) c.set(e.source.platform, (c.get(e.source.platform) ?? 0) + 1);
  return [...c.entries()].sort((a, b) => b[1] - a[1]);
}
