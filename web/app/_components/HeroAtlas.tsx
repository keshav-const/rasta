import atlas from "@/data/hero-atlas.json";
import HeroReceipt, { type ReceiptItem } from "./HeroReceipt";

// Homepage hero picture: India drawn as a halftone from the graph itself. Each dot is one
// 0.32-degree grid cell of the official boundary (web/data/hero-atlas.json, written by
// scripts/export_map_points.py); its size grows with the number of entities in the cell and it
// turns vermilion where some of them are corroborated by 2+ sources. Empty cells keep a faint
// dot so the country's shape reads. Pre-rendered to public/hero-atlas.svg: no client JS for
// the map. The pinned "receipt" for a real, well-sourced place is the only interactive part.

const UNIT = 10;
const KX = Math.cos((22.5 * Math.PI) / 180); // same east-west squeeze the export assumes
export const ATLAS_W = atlas.cols * UNIT * KX;
export const ATLAS_H = atlas.rows * UNIT;

/** Project lat/lng into the atlas viewBox. */
export function project(lat: number, lng: number): [number, number] {
  return [((lng - atlas.lng0) / atlas.step) * UNIT * KX, ((atlas.lat1 - lat) / atlas.step) * UNIT];
}

const nf = new Intl.NumberFormat("en-IN");

export default function HeroAtlas({ items }: { items: ReceiptItem[] }) {
  const pins = items
    .filter((it) => it.lat != null && it.lng != null)
    .map((it) => ({ ...it, xy: project(it.lat!, it.lng!) }));

  return (
    <figure className="relative m-0">
      <div className="relative">
        {/* The halftone itself is a static file (public/hero-atlas.svg, written by
            scripts/export_map_points.py with the same geometry as project() below): ~15 KB
            gzipped and CDN-cached, where ~3,000 inline <circle>s made the HTML 1.15 MB. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/hero-atlas.svg"
          width={Math.round(ATLAS_W)}
          height={ATLAS_H}
          className="block h-auto w-full"
          alt={`Map of India drawn from ${nf.format(atlas.entities)} geocoded entities in the graph`}
          fetchPriority="high"
        />
        <HeroReceipt items={pins} width={ATLAS_W} height={ATLAS_H} />
      </div>

      <figcaption className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-line pt-3 sm:max-w-[50%] font-mono text-[10px] uppercase tracking-[0.2em] text-ink-mute">
        <span>Plate I · The graph, by grid cell</span>
        <span className="flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-ink/60" /> Places
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-vermilion" /> 3+ corroborated
        </span>
        <span>{nf.format(atlas.entities)} geocoded</span>
      </figcaption>
    </figure>
  );
}
