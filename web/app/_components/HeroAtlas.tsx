import atlas from "@/data/hero-atlas.json";
import HeroReceipt, { type ReceiptItem } from "./HeroReceipt";

// Homepage hero picture: India drawn as a halftone from the graph itself. Each dot is one
// 0.32-degree grid cell of the official boundary (web/data/hero-atlas.json, written by
// scripts/export_map_points.py); its size grows with the number of entities in the cell and it
// turns vermilion where some of them are corroborated by 2+ sources. Empty cells keep a faint
// dot so the country's shape reads. Server-rendered SVG: no image files, no client JS for the
// map. The pinned "receipt" for a real, well-sourced place is the only interactive part.

const UNIT = 10;
const KX = Math.cos((22.5 * Math.PI) / 180); // same east-west squeeze the export assumes
export const ATLAS_W = atlas.cols * UNIT * KX;
export const ATLAS_H = atlas.rows * UNIT;

/** Project lat/lng into the atlas viewBox. */
export function project(lat: number, lng: number): [number, number] {
  return [((lng - atlas.lng0) / atlas.step) * UNIT * KX, ((atlas.lat1 - lat) / atlas.step) * UNIT];
}

function radius(n: number): number {
  if (n === 0) return 1.1;
  return Math.min(1.7 + Math.log2(n + 1) * 0.42, 4.6);
}

const nf = new Intl.NumberFormat("en-IN");

export default function HeroAtlas({ items }: { items: ReceiptItem[] }) {
  const cells = atlas.cells as [number, number, number, number][];
  const pins = items
    .filter((it) => it.lat != null && it.lng != null)
    .map((it) => ({ ...it, xy: project(it.lat!, it.lng!) }));

  return (
    <figure className="relative m-0">
      <div className="relative">
        <svg
          viewBox={`0 0 ${ATLAS_W.toFixed(1)} ${ATLAS_H}`}
          className="block h-auto w-full"
          role="img"
          aria-label={`Map of India drawn from ${nf.format(atlas.entities)} geocoded entities in the graph`}
        >
          {cells.map(([c, r, n, corr]) => {
            const x = (c + 0.5) * UNIT * KX;
            const y = (r + 0.5) * UNIT;
            // vermilion only where corroboration is dense enough to mean something
            const hot = corr >= 3;
            const fill = hot ? "var(--color-vermilion)" : "var(--color-ink)";
            const opacity = n === 0 ? 0.14 : hot ? Math.min(0.6 + corr * 0.03, 1) : 0.3 + Math.min(n, 12) * 0.04;
            return (
              <circle
                key={`${c}-${r}`}
                cx={x.toFixed(1)}
                cy={y}
                r={radius(n).toFixed(2)}
                fill={fill}
                fillOpacity={opacity.toFixed(2)}
                className="atlas-dot"
                style={{ animationDelay: `${(r * 14 + c * 4) % 1400}ms` }}
              />
            );
          })}
        </svg>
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
