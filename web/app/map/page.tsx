import Link from "next/link";
import type { Metadata } from "next";
import { SiteHeader } from "@/app/_components/site-header";
import { SiteFooter } from "@/app/_components/SiteFooter";
import { PageTexture } from "@/app/_components/PageTexture";
import { Reveal } from "@/app/_components/reveal";
import IndiaMap from "@/app/_components/IndiaMap";
import { getStats } from "@/lib/khoj";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "The graph, mapped — Khoj",
  description: "Every geolocated place in Khoj's cultural graph, across India — filter by kind and corroboration.",
};

const nf = new Intl.NumberFormat("en-IN");

export default async function MapPage() {
  const stats = await getStats();

  return (
    <div className="min-h-screen">
      <PageTexture />
      <SiteHeader />
      <main className="mx-auto max-w-6xl px-6 pb-20 pt-28">
        <Reveal>
          <Link href="/" className="text-sm text-ink-soft transition hover:text-ink">
            ← Home
          </Link>
          <div className="mt-3 flex flex-wrap items-end justify-between gap-4">
            <div>
              <h1 className="font-display text-4xl font-semibold text-ink sm:text-5xl">The graph, mapped</h1>
              <p className="mt-2 max-w-2xl text-ink-soft">
                Every geolocated place in the graph, drawn across India. Each dot is a real entity, sized by how many
                independent sources corroborate it. Filter by kind, or show only the well-sourced — then click through
                to the receipts.
              </p>
            </div>
            <div className="shrink-0 font-mono text-xs uppercase tracking-[0.16em] text-ink-mute">
              {stats ? `${nf.format(stats.places)} entities · ${nf.format(stats.cities)} destinations` : ""}
            </div>
          </div>
        </Reveal>

        <Reveal>
          <div className="mt-6">
            <IndiaMap />
          </div>
        </Reveal>

        <Reveal>
          <p className="mt-4 text-xs text-ink-mute">
            Cultural entities that anchor to a region rather than a pin (many festivals, crafts and cuisines) aren’t
            plotted here — browse those under{" "}
            <Link href="/explore" className="text-vermilion hover:underline">
              Explore
            </Link>
            . Coordinates come from the pipeline’s multi-provider geocoder; a place without a confident location is
            omitted rather than guessed.
          </p>
        </Reveal>
      </main>
      <SiteFooter />
    </div>
  );
}
