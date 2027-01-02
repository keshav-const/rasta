// Shared, UI-only formatting helpers for the consumer site. Keeps the type labels and
// platform badges identical across the home page, city pages, POI pages and search.
import type { Place } from "./khoj";

export const pretty = (s: string | null | undefined) =>
  (s ?? "").replace(/[_-]/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

export const TYPE_LABELS: Record<string, string> = {
  festival: "Festival",
  cuisine: "Cuisine",
  dish: "Dish",
  sport: "Sport",
  craft: "Craft",
  performing_art: "Performing art",
  art_form: "Art form",
  cultural: "Culture",
  activity: "Activity",
};

export function typeLabel(entity_type: string, category: string | null): string {
  if (entity_type === "poi") return pretty(category) || "Place";
  return TYPE_LABELS[entity_type] ?? pretty(entity_type);
}

export const placeTypeLabel = (p: Pick<Place, "entity_type" | "category">) =>
  typeLabel(p.entity_type, p.category);

export const PLATFORM: Record<string, { label: string; glyph: string }> = {
  youtube: { label: "YouTube", glyph: "▶" },
  wikipedia: { label: "Wikipedia", glyph: "W" },
  blog: { label: "Blog", glyph: "✎" },
  podcast: { label: "Podcast", glyph: "🎙" },
  reddit: { label: "Reddit", glyph: "r/" },
};
export const platformMeta = (p: string) => PLATFORM[p] ?? { label: pretty(p), glyph: "•" };

// Category groups surfaced as filter chips on the India map. Each maps to a set of
// poi_category substrings (matched case-insensitively) so related categories collapse into
// one human filter (e.g. "Food & drink" = restaurant/street_food/cafe/sweet_shop/…). An
// empty `cats` means "everything". Client-side only — the map filters loaded points in-browser.
export const MAP_FILTERS: { key: string; label: string; cats: string[] }[] = [
  { key: "all", label: "Everything", cats: [] },
  { key: "heritage", label: "Heritage & monuments", cats: ["monument", "museum", "attraction", "fort", "palace", "archae", "heritage", "memorial", "tomb", "stepwell"] },
  { key: "worship", label: "Temples & worship", cats: ["temple", "mosque", "church", "gurdwara", "shrine", "pilgrim", "math", "dargah"] },
  { key: "food", label: "Food & drink", cats: ["restaurant", "street_food", "cafe", "sweet_shop", "bakery", "bar", "dhaba", "food"] },
  { key: "nature", label: "Nature & outdoors", cats: ["beach", "park", "viewpoint", "waterfall", "lake", "national", "wildlife", "sanctuary", "hill", "garden", "trek", "river", "cave", "dam"] },
  { key: "markets", label: "Markets & shopping", cats: ["market", "mall", "shop", "bazaar", "emporium"] },
  { key: "stay", label: "Stays", cats: ["hotel", "resort", "homestay", "guest"] },
];

// The cultural "themes" surfaced in browse UIs (type= filters on the API).
export const THEMES: { key: string; label: string }[] = [
  { key: "cultural", label: "Arts & culture" },
  { key: "festival", label: "Festivals" },
  { key: "cuisine", label: "Cuisines" },
  { key: "dish", label: "Dishes" },
  { key: "craft", label: "Crafts" },
  { key: "sport", label: "Sports" },
];

// Freshness is band-aware in the API (rasta-api internal/store computeFreshness): volatile
// categories (restaurants, cafés, hotels, shops, markets…) stay fully current for 180 days,
// everything else that can change (monuments, parks, museums) for 730. So a monument whose newest
// source is 711 days old is legitimately "fresh". Saying "fresh · 711 days old" without the band
// reads as a contradiction — describeFreshness gives the label AND the reason.
const VOLATILE = new Set([
  "restaurant", "cafe", "bar", "street_food", "bakery", "sweet_shop",
  "hotel", "hostel", "shop", "market", "mall", "salon", "coworking",
]);

export function humanAge(days: number): string {
  if (days < 45) return `${days} day${days === 1 ? "" : "s"}`;
  if (days < 365) return `${Math.round(days / 30)} months`;
  const y = days / 365;
  return `${y < 2 ? y.toFixed(1) : Math.round(y)} years`;
}

export function describeFreshness(
  f: Place["freshness"],
  category: string | null,
): { label: string; detail: string } {
  if (!f) return { label: "Enduring", detail: "Traditions, crafts and cuisines don’t go out of date." };
  const volatile = !!category && VOLATILE.has(category);
  const window = volatile ? "6 months" : "2 years";
  const kind = volatile ? "Places that change often (food, stays, shops)" : "Monuments, parks and museums";
  if (f.age_days == null || f.label === "unknown") return { label: "Undated", detail: "No source carries a date." };
  const label = { fresh: "Current", aging: "Aging", stale: "Stale" }[f.label] ?? pretty(f.label);
  return { label, detail: `Newest source is ${humanAge(f.age_days)} old. ${kind} count as current for ${window}.` };
}

/** A live count for marketing copy, rounded DOWN so it stays true as the graph grows:
 *  15,517 -> "15,500+", 2,200 -> "2,200+", 840 -> "840+". Hard-coded copy went stale
 *  ("12,000+" while the API served 15,517), so pages derive it from /v1/stats instead. */
export function atLeast(n: number): string {
  const step = n >= 1000 ? 100 : n >= 100 ? 10 : 1;
  return `${new Intl.NumberFormat("en-IN").format(Math.floor(n / step) * step)}+`;
}
