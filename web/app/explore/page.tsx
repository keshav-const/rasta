import Link from "next/link";
import type { Metadata } from "next";
import { SiteHeader } from "@/app/_components/site-header";
import { SiteFooter } from "@/app/_components/SiteFooter";
import { PageTexture } from "@/app/_components/PageTexture";
import { Reveal } from "@/app/_components/reveal";
import { EntityCard } from "@/app/_components/EntityCard";
import { listCities, listPlacesWithMeta, type City, type Place } from "@/lib/khoj";
import { THEMES, pretty } from "@/lib/display";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Explore India's culture — Khoj" };

// Faceted explorer. Every facet is a URL param, so any view is shareable/bookmarkable and the
// page needs no client JS: facets are plain links, the destination/search box is a GET form,
// and paging follows the API's keyset cursor (meta.next_cursor).

type SP = {
  type?: string;
  category?: string;
  city?: string;
  q?: string;
  min?: string;
  sort?: string;
  cursor?: string;
  /** Offset paging — used for trust/freshness sorts, which the API pages by offset only
   *  (it issues keyset cursors for the default recommendation sort). */
  offset?: string;
};

const KINDS: { key: string; label: string }[] = [{ key: "poi", label: "Places" }, ...THEMES];

// Single poi_category values the API filters on exactly (most common in the graph).
const PLACE_CATEGORIES = [
  "attraction",
  "temple",
  "monument",
  "museum",
  "market",
  "restaurant",
  "street_food",
  "cafe",
  "sweet_shop",
  "park",
  "viewpoint",
  "beach",
  "mosque",
];

const SORTS: { key: string; label: string }[] = [
  { key: "", label: "Recommended" },
  { key: "trust", label: "Most corroborated" },
  { key: "freshness", label: "Freshest" },
];

const MINS: { key: string; label: string }[] = [
  { key: "", label: "Any" },
  { key: "2", label: "2+ sources" },
  { key: "3", label: "3+ sources" },
];

const PAGE = 24;

/** Build an /explore href from the current params plus a patch. Changing any facet drops the
 *  cursor (you start again at page one of the new result set). */
function href(cur: SP, patch: Partial<SP>): string {
  const next: SP = { ...cur, ...patch };
  if (!("cursor" in patch)) delete next.cursor;
  if (!("offset" in patch)) delete next.offset;
  // category only makes sense for places
  if (next.type && next.type !== "poi") delete next.category;
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(next)) if (v) p.set(k, String(v));
  const s = p.toString();
  return s ? `/explore?${s}` : "/explore";
}

function Chip({ active, to, children }: { active: boolean; to: string; children: React.ReactNode }) {
  return (
    <Link
      href={to}
      scroll={false}
      aria-current={active ? "true" : undefined}
      className={`rounded-full border px-3 py-1.5 text-xs font-medium transition ${
        active ? "border-vermilion bg-vermilion/10 text-vermilion" : "border-line text-ink-soft hover:border-ink hover:text-ink"
      }`}
    >
      {children}
    </Link>
  );
}

function Facet({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="border-t border-line pt-4">
      <div className="eyebrow mb-2.5">{label}</div>
      <div className="flex flex-wrap gap-1.5">{children}</div>
    </div>
  );
}

export default async function ExplorePage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const type = sp.type || "cultural";
  const cur: SP = { ...sp, type };
  const minSources = sp.min ? Number(sp.min) : undefined;
  const sort = sp.sort === "trust" || sp.sort === "freshness" ? sp.sort : undefined;
  // Default sort pages by keyset cursor; trust/freshness page by offset (API behaviour).
  const offsetPaged = Boolean(sort);
  const offset = offsetPaged ? Math.max(0, Number(sp.offset) || 0) : 0;

  const [env, citiesRaw] = await Promise.all([
    listPlacesWithMeta({
      type,
      category: type === "poi" ? sp.category || undefined : undefined,
      city: sp.city || undefined,
      q: sp.q || undefined,
      min_sources: minSources,
      sort,
      limit: PAGE,
      cursor: offsetPaged ? undefined : sp.cursor || undefined,
      offset: offsetPaged && offset > 0 ? offset : undefined,
    }),
    listCities({ limit: 100 }),
  ]);

  const places = (env?.data ?? []) as Place[];
  const nextCursor = offsetPaged ? undefined : (env?.meta?.next_cursor as string | undefined) || undefined;
  // Offset mode has no "has more" flag; a full page means there may be another.
  const nextOffset = offsetPaged && places.length === PAGE ? offset + PAGE : undefined;
  const hasMore = Boolean(nextCursor || nextOffset !== undefined);
  const laterPage = Boolean(sp.cursor) || offset > 0;
  const cities = ((citiesRaw ?? []) as City[]).filter((c) => c.places > 0);
  const kindLabel = KINDS.find((k) => k.key === type)?.label ?? pretty(type);
  const activeFilters = [sp.category, sp.city, sp.q, sp.min, sp.sort].filter(Boolean).length;

  return (
    <div className="min-h-screen">
      <PageTexture />
      <SiteHeader />
      <main className="mx-auto max-w-6xl px-6 pb-20 pt-28">
        <Reveal>
          <Link href="/" className="text-sm text-ink-soft transition hover:text-ink">
            ← Home
          </Link>
          <div className="eyebrow mt-4">Catalogue</div>
          <h1 className="mt-2 font-display text-4xl font-semibold text-ink sm:text-5xl">Explore India’s culture</h1>
          <p className="mt-2 max-w-2xl text-ink-soft">
            Places, festivals, crafts, cuisines and folk sports — narrow by kind, destination and how well each one is
            corroborated. Every result links to its sources.
          </p>
        </Reveal>

        <div className="mt-10 grid gap-10 lg:grid-cols-[17rem_1fr]">
          {/* ---------- facet rail ---------- */}
          <aside className="space-y-4 lg:sticky lg:top-28 lg:self-start" aria-label="Filters">
            {/* destination + text search: a GET form that preserves the other facets */}
            <form action="/explore" method="get" className="space-y-2">
              <input type="hidden" name="type" value={type} />
              {sp.category && <input type="hidden" name="category" value={sp.category} />}
              {sp.min && <input type="hidden" name="min" value={sp.min} />}
              {sp.sort && <input type="hidden" name="sort" value={sp.sort} />}
              <div className="eyebrow mb-1.5">Search &amp; destination</div>
              <input
                name="q"
                defaultValue={sp.q ?? ""}
                placeholder="Name contains…"
                aria-label="Search by name"
                className="w-full rounded-lg border border-line bg-paper-card px-3 py-2 text-sm text-ink placeholder:text-ink-mute focus:border-ink/40 focus:outline-none"
              />
              <input
                name="city"
                list="explore-cities"
                defaultValue={sp.city ?? ""}
                placeholder="Destination, e.g. jaipur"
                aria-label="Destination"
                className="w-full rounded-lg border border-line bg-paper-card px-3 py-2 text-sm text-ink placeholder:text-ink-mute focus:border-ink/40 focus:outline-none"
              />
              <datalist id="explore-cities">
                {cities.map((c) => (
                  <option key={c.slug} value={c.slug}>
                    {pretty(c.name)} · {c.places}
                  </option>
                ))}
              </datalist>
              <button
                type="submit"
                className="w-full rounded-lg bg-ink px-3 py-2 text-sm font-medium text-paper transition hover:opacity-90"
              >
                Apply
              </button>
            </form>

            <Facet label="Kind">
              {KINDS.map((k) => (
                <Chip key={k.key} active={k.key === type} to={href(cur, { type: k.key })}>
                  {k.label}
                </Chip>
              ))}
            </Facet>

            {type === "poi" && (
              <Facet label="Category">
                <Chip active={!sp.category} to={href(cur, { category: undefined })}>
                  All
                </Chip>
                {PLACE_CATEGORIES.map((c) => (
                  <Chip key={c} active={sp.category === c} to={href(cur, { category: c })}>
                    {pretty(c)}
                  </Chip>
                ))}
              </Facet>
            )}

            <Facet label="Corroboration">
              {MINS.map((m) => (
                <Chip key={m.key || "any"} active={(sp.min ?? "") === m.key} to={href(cur, { min: m.key || undefined })}>
                  {m.label}
                </Chip>
              ))}
            </Facet>

            <Facet label="Sort">
              {SORTS.map((s) => (
                <Chip key={s.key || "rec"} active={(sp.sort ?? "") === s.key} to={href(cur, { sort: s.key || undefined })}>
                  {s.label}
                </Chip>
              ))}
            </Facet>

            {activeFilters > 0 && (
              <div className="border-t border-line pt-4">
                <Link href={href({ type }, {})} className="text-xs font-medium text-vermilion hover:underline">
                  Clear {activeFilters} filter{activeFilters > 1 ? "s" : ""}
                </Link>
              </div>
            )}
          </aside>

          {/* ---------- results ---------- */}
          <section aria-live="polite">
            <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-line pb-3">
              <h2 className="font-display text-xl font-semibold text-ink">
                {kindLabel}
                {sp.city ? <span className="text-ink-mute"> · {pretty(sp.city)}</span> : null}
                {sp.category ? <span className="text-ink-mute"> · {pretty(sp.category)}</span> : null}
              </h2>
              <div className="font-mono text-xs uppercase tracking-[0.14em] text-ink-mute">
                {env === null
                  ? "API unreachable"
                  : `${places.length} shown${hasMore ? " · more available" : ""}${
                      offsetPaged && offset > 0 ? ` · from #${offset + 1}` : laterPage ? " · later page" : ""
                    }`}
              </div>
            </div>

            {env === null ? (
              <p className="mt-6 rounded-2xl border border-dashed border-line px-4 py-10 text-center text-ink-mute">
                The API is waking up — refresh in a moment.
              </p>
            ) : places.length === 0 ? (
              <p className="mt-6 rounded-2xl border border-dashed border-line px-4 py-10 text-center text-ink-mute">
                Nothing matches these filters — try widening the corroboration or clearing the destination.
              </p>
            ) : (
              <div className="mt-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {places.map((p) => (
                  <EntityCard key={p.slug + p.city} p={p} />
                ))}
              </div>
            )}

            {(laterPage || hasMore) && (
              <div className="mt-8 flex items-center justify-between border-t border-line pt-5 text-sm">
                {laterPage ? (
                  <div className="flex gap-4">
                    <Link href={href(cur, {})} className="text-ink-soft hover:text-ink">
                      ← First page
                    </Link>
                    {offsetPaged && offset > PAGE && (
                      <Link href={href(cur, { offset: String(offset - PAGE) })} className="text-ink-soft hover:text-ink">
                        ‹ Previous
                      </Link>
                    )}
                  </div>
                ) : (
                  <span />
                )}
                {hasMore && (
                  <Link
                    href={nextCursor ? href(cur, { cursor: nextCursor }) : href(cur, { offset: String(nextOffset) })}
                    className="rounded-lg border border-line px-4 py-2 font-medium text-ink transition hover:border-ink"
                  >
                    Next page →
                  </Link>
                )}
              </div>
            )}
          </section>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
