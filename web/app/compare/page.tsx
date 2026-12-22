import Link from "next/link";
import type { Metadata } from "next";
import { SiteHeader } from "@/app/_components/site-header";
import { SiteFooter } from "@/app/_components/SiteFooter";
import { PageTexture } from "@/app/_components/PageTexture";
import { Reveal } from "@/app/_components/reveal";
import { getPlace, searchPlacesResult, type PlaceDetail } from "@/lib/khoj";
import { describeFreshness, platformMeta, pretty, typeLabel } from "@/lib/display";
import {
  MAX_COMPARE,
  compareHref,
  decodeEntities,
  haversineKm,
  parseRefs,
  platformCounts,
  refKey,
  sharedSources,
  shortUrl,
  type EntityRef,
} from "@/lib/compare";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Compare places side by side — Khoj" };

// Side-by-side comparison of up to three entities, live from the API (/v1/places/{slug}).
// State lives in the URL (?e=slug@city, repeated) so a comparison is shareable; adding and
// removing are plain links and the search box is a GET form — no client JS.

const nf = new Intl.NumberFormat("en-IN");

const EXAMPLES: { label: string; refs: EntityRef[] }[] = [
  { label: "Hawa Mahal vs Amber Fort", refs: [{ slug: "hawa-mahal", city: "jaipur" }, { slug: "amber-fort", city: "jaipur" }] },
  {
    label: "Taj Mahal vs Humayun’s Tomb vs Qutub Minar",
    refs: [
      { slug: "taj-mahal", city: "agra" },
      { slug: "humayuns-tomb", city: "delhi" },
      { slug: "qutub-minar", city: "delhi" },
    ],
  },
];

function Meter({ value }: { value: number }) {
  const pct = Math.round(Math.max(0, Math.min(1, value)) * 100);
  return (
    <div className="flex items-center gap-2.5">
      {/* same validated meter as /provenance: accent fill on a lighter step of the same hue */}
      <div className="h-2.5 flex-1 overflow-hidden rounded bg-vermilion-soft" aria-hidden>
        <div className="h-full rounded bg-vermilion" style={{ width: `${pct}%` }} />
      </div>
      <span className="w-10 text-right font-mono text-xs tabular-nums text-ink">{pct}%</span>
    </div>
  );
}

function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <tr className="border-t border-line align-top [&>td:last-child]:pr-5">
      <th scope="row" className="sticky left-0 z-[1] w-28 bg-paper-card py-4 pl-4 pr-3 text-left sm:w-40 sm:pl-5 sm:pr-4">
        <div className="eyebrow">{label}</div>
        {hint && <div className="mt-1 hidden text-[11px] font-normal normal-case leading-snug text-ink-mute sm:block">{hint}</div>}
      </th>
      {children}
    </tr>
  );
}

export default async function ComparePage({ searchParams }: { searchParams: Promise<{ e?: string | string[]; q?: string }> }) {
  const sp = await searchParams;
  const refs = parseRefs(sp.e);
  const q = (sp.q ?? "").trim().slice(0, 80);

  const [places, search] = await Promise.all([
    Promise.all(refs.map((r) => getPlace(r.slug, r.city))),
    q && refs.length < MAX_COMPARE ? searchPlacesResult(q, 8) : Promise.resolve(null),
  ]);

  const shared = sharedSources(places);
  const anchorPlace = places.find((p) => p && p.lat != null && p.lng != null) ?? null;
  const anchor = anchorPlace ? { name: anchorPlace.name, lat: anchorPlace.lat!, lng: anchorPlace.lng! } : null;
  const inCompare = new Set(refs.map(refKey));
  const cell = "py-4 px-3 text-sm text-ink-soft min-w-[13rem] sm:min-w-[14rem]";

  return (
    <div className="min-h-screen">
      <PageTexture />
      <SiteHeader />
      <main className="mx-auto max-w-6xl px-6 pb-20 pt-28">
        <Reveal>
          <div className="eyebrow">Compare</div>
          <h1 className="mt-2 font-display text-4xl font-semibold text-ink sm:text-5xl">
            Side by side, <span className="serif-accent italic font-normal text-vermilion">with receipts</span>
          </h1>
          <p className="mt-2 max-w-2xl text-ink-soft">
            Up to {MAX_COMPARE} places or traditions: how well each is corroborated, where its sources come from, what they
            claim — and which sources mention more than one.
          </p>
        </Reveal>

        {/* add-an-entity: GET form that keeps the current selection */}
        {refs.length < MAX_COMPARE && (
          <form action="/compare" method="get" className="mt-8 flex max-w-xl gap-2">
            {refs.map((r) => (
              <input key={refKey(r)} type="hidden" name="e" value={refKey(r)} />
            ))}
            <input
              name="q"
              defaultValue={q}
              placeholder={refs.length ? "Add another — search by name" : "Search a place or tradition to start"}
              aria-label="Search entities to compare"
              className="flex-1 rounded-lg border border-line bg-paper-card px-3 py-2 text-sm text-ink placeholder:text-ink-mute focus:border-ink/40 focus:outline-none"
            />
            <button type="submit" className="rounded-lg bg-ink px-4 py-2 text-sm font-medium text-paper hover:opacity-90">
              Search
            </button>
          </form>
        )}

        {search && (
          <div className="mt-3 max-w-xl rounded-2xl border border-line bg-paper-card p-2">
            {!search.ok ? (
              <p className="px-2 py-3 text-sm text-ink-mute">The API is waking up — try again in a moment.</p>
            ) : search.data.length === 0 ? (
              <p className="px-2 py-3 text-sm text-ink-mute">No matches for “{q}”.</p>
            ) : (
              <ul>
                {search.data.map((p) => {
                  const ref = { slug: p.slug, city: p.city };
                  const added = inCompare.has(refKey(ref));
                  return (
                    <li key={refKey(ref)} className="flex items-center justify-between gap-3 rounded-lg px-2 py-2 hover:bg-paper-soft/60">
                      <div className="min-w-0">
                        <div className="truncate text-sm font-medium text-ink">{p.name}</div>
                        <div className="text-xs text-ink-mute">
                          {typeLabel(p.entity_type, p.category)} · {pretty(p.city)} · {p.trust.sources} source
                          {p.trust.sources === 1 ? "" : "s"}
                        </div>
                      </div>
                      {added ? (
                        <span className="text-xs text-ink-mute">Added</span>
                      ) : (
                        <Link
                          href={compareHref([...refs, ref])}
                          className="shrink-0 rounded-full border border-line px-3 py-1 text-xs font-medium text-ink hover:border-ink"
                        >
                          + Add
                        </Link>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}

        {refs.length === 0 ? (
          <div className="mt-10 rounded-2xl border border-dashed border-line p-8">
            <div className="eyebrow">Try</div>
            <ul className="mt-3 space-y-2">
              {EXAMPLES.map((ex) => (
                <li key={ex.label}>
                  <Link href={compareHref(ex.refs)} className="font-display text-lg text-ink hover:text-vermilion">
                    {ex.label} →
                  </Link>
                </li>
              ))}
            </ul>
            <p className="mt-4 text-sm text-ink-mute">Or use “Compare ⇄” on any place’s page.</p>
          </div>
        ) : (
          <>
            <div className="mt-10 overflow-x-auto rounded-2xl border border-line bg-paper-card">
              {/* fixed layout: the label column keeps its width; entity columns share the rest, and on
                  narrow screens the min-width makes the table scroll under the sticky labels */}
              <table className="w-full table-fixed border-collapse" style={{ minWidth: `${7 + places.length * 13}rem` }}>
                <caption className="sr-only">Comparison of {places.filter(Boolean).map((p) => p!.name).join(", ")}</caption>
                <thead>
                  <tr>
                    <td className="sticky left-0 z-[1] w-28 bg-paper-card pl-4 sm:w-40 sm:pl-5" />
                    {places.map((p, i) => {
                      const ref = refs[i]!;
                      const without = compareHref(refs.filter((_, j) => j !== i));
                      return (
                        <th key={refKey(ref)} scope="col" className="min-w-[14rem] px-3 pb-4 pt-5 text-left align-top">
                          <div className="flex items-start justify-between gap-2">
                            {p ? (
                              <Link href={`/poi/${p.slug}?city=${p.city}`} className="font-display text-xl font-semibold leading-tight text-ink hover:text-vermilion">
                                {p.name}
                              </Link>
                            ) : (
                              <span className="font-display text-xl font-semibold text-ink-mute">{ref.slug}</span>
                            )}
                            <Link href={without} aria-label={`Remove ${p?.name ?? ref.slug}`} className="text-ink-mute hover:text-ink">
                              ×
                            </Link>
                          </div>
                          <div className="mt-1 text-xs font-normal text-ink-mute">
                            {p ? `${typeLabel(p.entity_type, p.category)} · ${pretty(p.city)}` : "Not found — it may have been merged or renamed."}
                          </div>
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody>
                  <Row label="Corroboration" hint="Khoj trust score from independent sources and platforms">
                    {places.map((p, i) => (
                      <td key={i} className={cell}>
                        {p ? <Meter value={p.trust.score} /> : "—"}
                      </td>
                    ))}
                  </Row>
                  <Row label="Sources">
                    {places.map((p, i) => (
                      <td key={i} className={cell}>
                        {p ? (
                          <>
                            <span className="text-lg font-semibold text-ink">{p.trust.sources}</span> independent source
                            {p.trust.sources === 1 ? "" : "s"} across {p.trust.platforms} platform{p.trust.platforms === 1 ? "" : "s"}
                          </>
                        ) : (
                          "—"
                        )}
                      </td>
                    ))}
                  </Row>
                  <Row label="Source mix">
                    {places.map((p, i) => (
                      <td key={i} className={cell}>
                        {p ? (
                          <div className="flex flex-wrap gap-1.5">
                            {platformCounts(p).map(([plat, n]) => (
                              <span key={plat} className="rounded-full border border-line px-2 py-0.5 text-xs text-ink-soft">
                                {platformMeta(plat).glyph} {platformMeta(plat).label} · {n}
                              </span>
                            ))}
                          </div>
                        ) : (
                          "—"
                        )}
                      </td>
                    ))}
                  </Row>
                  <Row label="Freshness" hint="Is what the sources say still current?">
                    {places.map((p, i) => (
                      <td key={i} className={cell}>
                        {p ? (
                          <>
                            <span className="font-medium text-ink">{describeFreshness(p.freshness, p.category).label}</span>
                            <div className="mt-0.5 text-xs text-ink-mute">{describeFreshness(p.freshness, p.category).detail}</div>
                          </>
                        ) : (
                          "—"
                        )}
                      </td>
                    ))}
                  </Row>
                  <Row label="Location" hint={anchor ? `Distance from ${anchor.name}` : undefined}>
                    {places.map((p, i) => (
                      <td key={i} className={cell}>
                        {!p
                          ? "—"
                          : p.lat == null || p.lng == null
                            ? `${pretty(p.city)} · not pinned to a point`
                            : p === anchorPlace || !anchor
                              ? `${pretty(p.city)} · ${p.lat.toFixed(3)}, ${p.lng.toFixed(3)}`
                              : `${pretty(p.city)} · ${nf.format(Math.round(haversineKm(anchor, { lat: p.lat, lng: p.lng })))} km away`}
                      </td>
                    ))}
                  </Row>
                  <Row label="What sources say" hint="Top claims, each with its quote">
                    {places.map((p, i) => (
                      <td key={i} className={cell}>
                        {p ? <Claims p={p} /> : "—"}
                      </td>
                    ))}
                  </Row>
                </tbody>
              </table>
            </div>

            {places.filter(Boolean).length >= 2 && (
              <section className="mt-8">
                <div className="eyebrow">Shared sources</div>
                <h2 className="mt-1 font-display text-xl font-semibold text-ink">
                  {shared.length
                    ? `${shared.length} source${shared.length === 1 ? "" : "s"} mention more than one of these`
                    : "No source mentions more than one of these"}
                </h2>
                {shared.length > 0 && (
                  <ul className="mt-3 space-y-2">
                    {shared.slice(0, 10).map((s, k) => (
                      <li key={k} className="flex flex-wrap items-baseline gap-x-2 text-sm">
                        <span className="text-ink-mute">{platformMeta(s.source.platform).glyph}</span>
                        {s.source.url ? (
                          <a href={s.source.url} target="_blank" rel="noopener noreferrer" className="text-ink hover:text-vermilion hover:underline">
                            {decodeEntities(s.source.title ?? s.source.url)}
                          </a>
                        ) : (
                          <span className="text-ink">{decodeEntities(s.source.title ?? "Untitled source")}</span>
                        )}
                        {/* distinct pages can share a generic site title; the URL tells them apart */}
                        {s.source.platform !== "youtube" && shortUrl(s.source.url) && (
                          <span className="font-mono text-[11px] text-ink-mute">{shortUrl(s.source.url)}</span>
                        )}
                        <span className="text-xs text-ink-mute">— cites {s.entities.map((i) => places[i]!.name).join(" & ")}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}
          </>
        )}
      </main>
      <SiteFooter />
    </div>
  );
}

function Claims({ p }: { p: PlaceDetail }) {
  const claims = (p.evidence ?? [])
    .flatMap((e) => e.claims.map((c) => ({ c, platform: e.source.platform })))
    .filter(({ c }) => c.value && c.evidence)
    .sort((a, b) => (b.c.confidence ?? 0) - (a.c.confidence ?? 0))
    .slice(0, 4);
  if (!claims.length) return <span className="text-ink-mute">No quoted claims yet.</span>;
  return (
    <ul className="space-y-3">
      {claims.map(({ c, platform }, k) => (
        <li key={k}>
          <div className="text-ink">
            {c.field && <span className="text-xs uppercase tracking-wide text-ink-mute">{pretty(c.field)} · </span>}
            {decodeEntities(c.value ?? "")}
          </div>
          <blockquote className="mt-0.5 border-l-2 border-line pl-2 text-xs italic text-ink-mute">
            “{decodeEntities(c.evidence ?? "")}” <span className="not-italic">— {platformMeta(platform).label}</span>
          </blockquote>
        </li>
      ))}
    </ul>
  );
}
