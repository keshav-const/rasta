import Link from "next/link";
import type { Metadata } from "next";
import { SiteHeader } from "@/app/_components/site-header";
import { SiteFooter } from "@/app/_components/SiteFooter";
import { PageTexture } from "@/app/_components/PageTexture";
import { Reveal } from "@/app/_components/reveal";
import { BarRows } from "@/app/_components/BarRows";
import { THEMES, pretty } from "@/lib/display";
import snap from "@/data/provenance.json";

export const metadata: Metadata = { title: "Provenance — how well is the graph corroborated? — Khoj" };

// Static snapshot written by scripts/export_provenance.py at consolidation time (the public
// /v1/stats endpoint only exposes four totals). Imported at build time — no runtime DB access.

const nf = new Intl.NumberFormat("en-IN");
const pct = (n: number, d: number) => `${Math.round((n / Math.max(1, d)) * 100)}%`;

const PLATFORM_LABEL: Record<string, string> = {
  wikipedia: "Wikipedia",
  youtube: "YouTube videos",
  blog: "Travel blogs",
  podcast: "Podcasts",
  wikivoyage: "Wikivoyage",
  reddit: "Reddit threads",
};

function Tile({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="border-t border-ink/15 pt-3">
      <div className="text-xs text-ink-mute">{label}</div>
      <div className="mt-1 font-sans text-3xl font-semibold text-ink">{value}</div>
      {sub && <div className="mt-0.5 text-xs text-ink-mute">{sub}</div>}
    </div>
  );
}

function Panel({
  eyebrow,
  title,
  lede,
  children,
}: {
  eyebrow: string;
  title: string;
  lede: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-2xl border border-line bg-paper-card p-6 sm:p-7">
      <div className="eyebrow">{eyebrow}</div>
      <h2 className="mt-1.5 font-display text-xl font-semibold text-ink">{title}</h2>
      <p className="mt-1.5 max-w-prose text-sm text-ink-soft">{lede}</p>
      <div className="mt-5">{children}</div>
    </section>
  );
}

function Key({ color, children }: { color: string; children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: color }} />
      {children}
    </span>
  );
}

export default function ProvenancePage() {
  const s = snap;
  const generated = new Date(s.generated_at).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

  const bySources = s.by_sources.map((b) => ({
    label: b.k === "1" ? "1 source" : `${b.k} sources`,
    value: b.n,
    emphasis: b.k !== "1",
  }));
  const byPlatforms = s.by_platforms.map((b) => ({
    label: b.k === "1" ? "1 platform" : `${b.k} platforms`,
    value: b.n,
    emphasis: b.k !== "1",
  }));
  const byKind = s.by_kind
    .filter((k) => k.n >= 20) // shares over a handful of entities would mislead
    .map((k) => ({
      label: k.kind === "poi" ? "Places" : (THEMES.find((t) => t.key === k.kind)?.label ?? pretty(k.kind)),
      value: k.corroborated,
      of: k.n,
      note: `${nf.format(k.corroborated)} of ${nf.format(k.n)} with 2+ sources`,
    }));
  const platforms = s.source_platforms.map((p) => ({
    label: PLATFORM_LABEL[p.platform] ?? pretty(p.platform),
    value: p.n,
    emphasis: true,
  }));

  return (
    <div className="min-h-screen">
      <PageTexture />
      <SiteHeader />
      <main className="mx-auto max-w-6xl px-6 pb-20 pt-28">
        <Reveal>
          <div className="eyebrow">Receipts</div>
          <h1 className="mt-2 max-w-3xl font-display text-4xl font-semibold text-ink sm:text-5xl">
            How well is each fact <span className="serif-accent italic font-normal text-vermilion">corroborated</span>?
          </h1>
          <p className="mt-3 max-w-2xl text-ink-soft">
            Every entity in Khoj traces back to the documents it was extracted from. This page shows the graph as it
            is — including how much of it still rests on a single source.
          </p>
        </Reveal>

        <div className="mt-10 grid grid-cols-2 gap-x-8 gap-y-6 lg:grid-cols-4">
          <Tile label="Entities" value={nf.format(s.entities)} sub="active, each with ≥1 source" />
          <Tile
            label="Backed by 2+ sources"
            value={nf.format(s.corroborated)}
            sub={`${pct(s.corroborated, s.entities)} of entities`}
          />
          <Tile
            label="Across 2+ platforms"
            value={nf.format(s.cross_platform)}
            sub={`${pct(s.cross_platform, s.entities)} — e.g. Wikipedia and a video`}
          />
          <Tile label="Source documents" value={nf.format(s.sources)} sub={`${nf.format(s.claims)} quoted claims`} />
        </div>

        <div className="mt-12 grid gap-6 lg:grid-cols-2">
          <Panel
            eyebrow="Corroboration"
            title="Independent sources per entity"
            lede={
              <>
                Most of the graph is still single-sourced: newly added places usually start from one article and gain
                corroboration as more sources are ingested.
              </>
            }
          >
            <div className="mb-3 flex gap-4 text-xs text-ink-mute">
              <Key color="var(--color-vermilion)">Corroborated (2+)</Key>
              <Key color="#b5aa96">Single source</Key>
            </div>
            <BarRows rows={bySources} caption="Entities by number of independent sources" valueHeader="Entities" />
          </Panel>

          <Panel
            eyebrow="Independence"
            title="Distinct platforms per entity"
            lede={
              <>
                Two articles on the same site can share an origin. Agreement across platforms — an encyclopedia and a
                creator who visited — is the stronger signal.
              </>
            }
          >
            <div className="mb-3 flex gap-4 text-xs text-ink-mute">
              <Key color="var(--color-vermilion)">2+ platforms</Key>
              <Key color="#b5aa96">One platform</Key>
            </div>
            <BarRows rows={byPlatforms} caption="Entities by number of distinct source platforms" valueHeader="Entities" />
          </Panel>

          <Panel
            eyebrow="By kind"
            title="Share corroborated by 2+ sources"
            lede={<>Each bar is the share of that kind with at least two independent sources (kinds with ≥20 entities).</>}
          >
            <BarRows rows={byKind} mode="meter" caption="Share of each kind corroborated by 2+ sources" valueHeader="With 2+ sources" />
          </Panel>

          <Panel
            eyebrow="Sources"
            title="Where the source documents come from"
            lede={<>Resolved source documents by platform. Video and podcast sources come with timestamps on each claim.</>}
          >
            <BarRows rows={platforms} caption="Resolved source documents by platform" valueHeader="Documents" />
          </Panel>
        </div>

        <p className="mt-8 text-xs text-ink-mute">
          Snapshot of {generated}, regenerated after each data wave. Claims are counted on active entities, so the
          total can differ slightly from <Link href="/developers" className="underline hover:text-ink">/v1/stats</Link>.
          Every individual claim, with its quote and source, is on each place’s page.
        </p>
      </main>
      <SiteFooter />
    </div>
  );
}
