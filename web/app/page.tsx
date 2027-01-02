import Link from "next/link";
import HeroAtlas from "./_components/HeroAtlas";
import type { ReceiptItem } from "./_components/HeroReceipt";
import { SiteHeader } from "./_components/site-header";
import { SiteFooter } from "./_components/SiteFooter";
import { PageTexture } from "./_components/PageTexture";
import { Reveal } from "./_components/reveal";
import { EntityCard } from "./_components/EntityCard";
import SearchBox from "./_components/SearchBox";
import IndiaMap from "./_components/IndiaMap";
import { getPlace, getStats, listCities, listPlaces, type City, type Place, type PlaceDetail } from "@/lib/khoj";
import { THEMES, platformMeta, placeTypeLabel, pretty } from "@/lib/display";

// Cached and re-rendered at most every 5 minutes (ISR) instead of on every visit: the page
// makes ~8 API calls, and a cold Render instance made first visitors wait or see the
// "waking up" fallback. The graph changes in batches, so 5-minute-old numbers are fine.
export const revalidate = 300;

const nf = new Intl.NumberFormat("en-IN");

// Titles from blogs arrive with HTML entities (&#8217;); the receipt prints plain text.
const decode = (s: string) =>
  s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#039;|&apos;/g, "'");

/** A hero receipt: the place's sources as line items plus one quoted piece of evidence. */
function toReceipt(p: Place, d: PlaceDetail | null): ReceiptItem {
  const ev = d?.evidence ?? [];
  const quoteFrom = ev.find((e) => e.claims.some((c) => (c.evidence ?? "").length > 30 && (c.evidence ?? "").length < 150));
  const quote = quoteFrom?.claims.find((c) => (c.evidence ?? "").length > 30 && (c.evidence ?? "").length < 150);
  return {
    slug: p.slug,
    city: p.city,
    name: p.name,
    label: `${p.category === "other" ? "Place" : placeTypeLabel(p)} · ${pretty(p.city.replace(/-/g, " "))}`,
    lat: p.lat,
    lng: p.lng,
    sources: p.sources,
    platforms: new Set(ev.map((e) => e.source.platform)).size || 1,
    lines: ev.slice(0, 4).map((e) => ({
      platform: platformMeta(e.source.platform).label,
      // encyclopedias are one publisher: name the article; elsewhere name who published it
      who: decode(
        (["wikipedia", "wikivoyage"].includes(e.source.platform) ? e.source.title : e.source.creator) ||
          e.source.title ||
          "—",
      ),
      stance: e.stance,
    })),
    quote: quote?.evidence && quoteFrom
      ? { text: decode(quote.evidence), from: decode(quoteFrom.source.creator || platformMeta(quoteFrom.source.platform).label) }
      : null,
  };
}

export default async function Home() {
  // This site DOGFOODS the live API — everything below is fetched through it.
  const [stats, featuredRaw, citiesRaw] = await Promise.all([
    getStats(),
    listPlaces({ sort: "trust", min_sources: 2, limit: 9 }),
    listCities({ type: "city", limit: 24 }),
  ]);
  const featured = (featuredRaw ?? []) as Place[];
  const cities = ((citiesRaw ?? []) as City[]).filter((c) => c.places > 0);

  // Hero receipts: the five best-corroborated places that have coordinates, with their sources.
  const pinnable = featured.filter((p) => p.lat != null && p.lng != null).slice(0, 5);
  const details = await Promise.all(pinnable.map((p) => getPlace(p.slug, p.city)));
  const receipts = pinnable.map((p, k) => toReceipt(p, details[k] ?? null));

  return (
    <div>
      <PageTexture />
      {/* ---------------- Hero (museum/gallery) ---------------- */}
      <section className="relative overflow-hidden bg-paper">
        <SiteHeader />
        <div className="mx-auto grid max-w-6xl grid-cols-1 items-center gap-12 px-6 pb-16 pt-36 lg:grid-cols-[1.08fr_0.92fr] lg:gap-16 lg:pb-24 lg:pt-40">
          {/* left: editorial column */}
          <div>
            <Reveal>
              <div className="eyebrow flex items-center gap-2.5">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-vermilion" />
                A source-attributed cultural graph · India
              </div>
            </Reveal>
            <Reveal>
              <h1 className="mt-6 font-display text-5xl font-semibold leading-[1.02] text-ink sm:text-6xl lg:text-[4.1rem]">
                India’s places &amp; living culture, with{" "}
                <span className="serif-accent italic font-normal text-vermilion">receipts</span>.
              </h1>
            </Reveal>
            <Reveal>
              <p className="mt-6 max-w-xl text-lg leading-relaxed text-ink-soft">
                {stats ? nf.format(stats.places) : "Thousands of"} places and traditions — festivals, dance,
                crafts, cuisines and folk sports — each citing the independent sources behind it. No SEO
                slop, no fake reviews.
              </p>
            </Reveal>

            <Reveal>
              <SearchBox
                placeholder="Search a place, dish, festival or craft…"
                formClassName="mt-8 flex max-w-xl gap-2"
                inputClassName="flex-1 rounded-xl border border-line bg-paper-card px-4 py-3 text-ink placeholder:text-ink-mute focus:border-ink/40 focus:outline-none"
                buttonClassName="shrink-0 rounded-xl bg-vermilion px-5 py-3 font-medium text-paper transition hover:opacity-90"
              />
            </Reveal>

            <Reveal>
              <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
                <Link href="/developers" className="font-medium text-ink underline decoration-vermilion decoration-2 underline-offset-4 hover:text-vermilion">
                  Build with the API →
                </Link>
                <Link href="/map" className="text-ink-soft hover:text-ink">Open the map</Link>
                <Link href="/developers/pricing" className="text-ink-soft hover:text-ink">Pricing</Link>
              </div>
            </Reveal>

            {/* catalogue stat row */}
            {stats && (
              <Reveal>
                <dl className="mt-10 grid max-w-xl grid-cols-2 gap-x-6 gap-y-5 border-t border-line pt-6 sm:grid-cols-4">
                  {[
                    ["Entities", stats.places],
                    ["Destinations", stats.cities],
                    ["Sources", stats.sources],
                    ["Claims", stats.claims],
                  ].map(([label, v]) => (
                    <div key={label as string}>
                      <dd className="font-display text-2xl font-semibold text-ink sm:text-[1.75rem]">
                        {nf.format(v as number)}
                      </dd>
                      <dt className="eyebrow mt-0.5">{label as string}</dt>
                    </div>
                  ))}
                </dl>
              </Reveal>
            )}
          </div>

          {/* right: India drawn from the graph, with a receipt pinned to a real place */}
          <div className="mx-auto w-full max-w-md lg:max-w-none">
            <HeroAtlas items={receipts} />
          </div>
        </div>
      </section>

      {/* ---------------- Most corroborated ---------------- */}
      <section id="places" className="mx-auto max-w-6xl px-6 py-20 lg:py-24">
        <Reveal>
          <div className="flex items-end justify-between gap-4 border-b border-line pb-5">
            <div>
              <div className="eyebrow">Catalogue</div>
              <h2 className="mt-2 font-display text-3xl font-semibold text-ink">Most corroborated</h2>
              <p className="mt-1 text-ink-soft">The best-sourced entities in the graph right now.</p>
            </div>
            <Link href="/explore" className="shrink-0 text-sm font-medium text-vermilion hover:underline">
              Explore culture →
            </Link>
          </div>
        </Reveal>
        {featured.length > 0 ? (
          <div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {featured.map((p) => (
              <EntityCard key={p.slug + p.city} p={p} />
            ))}
          </div>
        ) : (
          <p className="mt-6 rounded-2xl border border-dashed border-line px-4 py-10 text-center text-ink-mute">
            The API is waking up — refresh in a moment.
          </p>
        )}
      </section>

      {/* ---------------- The graph, mapped ---------------- */}
      <section id="map" className="border-y border-line bg-paper-soft/40">
        <div className="mx-auto max-w-6xl px-6 py-16">
          <Reveal>
            <div className="flex items-end justify-between gap-4 border-b border-line pb-5">
              <div>
                <div className="eyebrow">Atlas</div>
                <h2 className="mt-2 font-display text-3xl font-semibold text-ink">The graph, mapped</h2>
                <p className="mt-1 max-w-xl text-ink-soft">
                  Every geolocated place across India, each one source-backed. Solid dots sit at the place itself;
                  rings are placed at their town&apos;s centre until we pin them exactly. Filter by kind or show only the
                  well-corroborated.
                </p>
              </div>
              <Link href="/map" className="shrink-0 text-sm font-medium text-vermilion hover:underline">
                Open full map →
              </Link>
            </div>
          </Reveal>
          <Reveal>
            <div className="mt-6">
              <IndiaMap />
            </div>
          </Reveal>
        </div>
      </section>

      {/* ---------------- Explore by culture ---------------- */}
      <section id="explore" className="border-y border-line bg-paper-soft/40">
        <div className="mx-auto max-w-6xl px-6 py-20 lg:py-24">
          <Reveal>
            <div className="eyebrow">Living traditions</div>
            <h2 className="mt-2 font-display text-3xl font-semibold text-ink">Explore by culture</h2>
            <p className="mt-1 text-ink-soft">Not places-only — India’s living traditions are first-class here.</p>
          </Reveal>
          <div className="mt-6 grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
            {THEMES.map((t) => (
              <Link
                key={t.key}
                href={`/explore?type=${t.key}`}
                className="group rounded-2xl border border-line bg-paper-card p-4 text-center transition hover:border-vermilion hover:shadow-[0_18px_40px_-28px_rgba(23,20,15,.5)]"
              >
                <div className="font-display text-base font-semibold text-ink group-hover:text-vermilion">
                  {t.label}
                </div>
              </Link>
            ))}
          </div>
        </div>
      </section>

      {/* ---------------- Browse destinations ---------------- */}
      <section id="cities" className="mx-auto max-w-6xl px-6 py-20 lg:py-24">
        <Reveal>
          <div className="eyebrow">Index</div>
          <h2 className="mt-2 font-display text-3xl font-semibold text-ink">Browse destinations</h2>
          <p className="mt-1 text-ink-soft">
            The best-covered {cities.length} of {stats ? nf.format(stats.cities) : "thousands of"} destinations across India.
          </p>
        </Reveal>
        <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {cities.map((c) => (
            <Link
              key={c.slug}
              href={`/city/${c.slug}`}
              className="group flex items-center justify-between rounded-xl border border-line bg-paper-card px-4 py-3 transition hover:border-ink/30"
            >
              <span className="truncate font-medium text-ink group-hover:text-vermilion">{pretty(c.name)}</span>
              <span className="shrink-0 font-mono text-xs tabular-nums text-ink-mute">{c.places}</span>
            </Link>
          ))}
        </div>
      </section>

      {/* ---------------- Developer CTA ---------------- */}
      <section className="border-t border-line bg-ink text-paper">
        <div className="mx-auto flex max-w-6xl flex-col items-start gap-4 px-6 py-14 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="font-display text-2xl font-semibold">Everything here is an API call.</h2>
            <p className="mt-1 max-w-xl text-paper/70">
              This whole site is the live demo of the Khoj API — the same provenance-first data, for your
              own product. Keyless to try.
            </p>
          </div>
          <Link
            href="/developers"
            className="shrink-0 rounded-xl bg-vermilion px-5 py-3 font-medium text-paper transition hover:opacity-90"
          >
            Build with the API →
          </Link>
        </div>
      </section>

      <SiteFooter />
    </div>
  );
}
