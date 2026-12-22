"use client";

import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import { THEMES, pretty } from "@/lib/display";

// State coverage choropleth. Shapes are DataMeet state polygons (CC BY 4.0), simplified and
// pre-projected to SVG paths by scripts/export_state_coverage.py, which also assigns every
// geocoded entity to a state (the graph has no state field). See web/ARCHITECTURE.md §1b.
//
// Colour: ONE sequential job per view, a single-hue vermilion ramp in 5 classes built in OKLCH
// and validated as an ordinal ramp on paper-card (monotone L, ΔL >= 0.06, light end 2.05:1).
// Identity never rides on colour alone: hover/focus tooltip, a selection panel, and a full
// table view carry every value.

export type StateDatum = {
  name: string;
  path: string;
  entities: number;
  corroborated: number;
  top: { slug: string; name: string; n: number }[];
  kinds: Record<string, number>;
};

export type StateCoverage = {
  generated_at: string;
  viewbox: number[];
  attribution: string;
  placed: number;
  snapped_offshore: number;
  unplaced: number;
  not_geocoded: number;
  states: StateDatum[];
};

const RAMP = ["#fe9374", "#f66940", "#e1450c", "#bc3500", "#922802"];
const NO_RATE = "#e3dccd"; // neutral: too few entities to rate a share

type Metric = "entities" | "share";
const MIN_FOR_SHARE = 20;

const METRICS: Record<Metric, { label: string; bins: number[]; fmt: (b: number) => string }> = {
  entities: { label: "Entities", bins: [50, 150, 300, 600], fmt: (b) => String(b) },
  share: { label: "Share with 2+ sources", bins: [0.1, 0.14, 0.18, 0.22], fmt: (b) => `${Math.round(b * 100)}%` },
};

const nf = new Intl.NumberFormat("en-IN");
const share = (s: StateDatum) => (s.entities ? s.corroborated / s.entities : 0);
const kindLabel = (k: string) => (k === "poi" ? "Places" : (THEMES.find((t) => t.key === k)?.label ?? pretty(k)));

function value(s: StateDatum, m: Metric): number | null {
  if (m === "entities") return s.entities;
  return s.entities >= MIN_FOR_SHARE ? share(s) : null;
}

function binOf(v: number, bins: number[]) {
  let i = 0;
  while (i < bins.length && v >= bins[i]!) i++;
  return i;
}

function fmtValue(s: StateDatum, m: Metric) {
  const v = value(s, m);
  if (v === null) return `too few to rate (${s.entities})`;
  return m === "entities" ? nf.format(v) : `${Math.round(v * 100)}%`;
}

export function StateMap({ data }: { data: StateCoverage }) {
  const [metric, setMetric] = useState<Metric>("entities");
  const [hover, setHover] = useState<{ name: string; x: number; y: number } | null>(null);
  const ranked = useMemo(() => [...data.states].sort((a, b) => b.entities - a.entities), [data.states]);
  const [selected, setSelected] = useState<string>(ranked[0]?.name ?? "");
  const box = useRef<HTMLDivElement>(null);
  const byName = useMemo(() => new Map(data.states.map((s) => [s.name, s])), [data.states]);
  const M = METRICS[metric];
  const sel = byName.get(selected);
  const hov = hover ? byName.get(hover.name) : undefined;
  const [, , vw, vh] = data.viewbox as [number, number, number, number];

  const fill = (s: StateDatum) => {
    const v = value(s, metric);
    return v === null ? NO_RATE : RAMP[binOf(v, M.bins)]!;
  };

  const place = (name: string, clientX: number, clientY: number) => {
    const b = box.current?.getBoundingClientRect();
    if (b) setHover({ name, x: clientX - b.left, y: clientY - b.top });
  };

  const legend = [
    `< ${M.fmt(M.bins[0]!)}`,
    ...M.bins.slice(0, -1).map((b, i) => `${M.fmt(b)}–${M.fmt(M.bins[i + 1]!)}`),
    `${M.fmt(M.bins[M.bins.length - 1]!)}+`,
  ];

  return (
    <div>
      {/* filter row: one row, above everything it scopes */}
      <div className="flex flex-wrap items-center gap-1.5" role="radiogroup" aria-label="Colour states by">
        {(Object.keys(METRICS) as Metric[]).map((k) => (
          <button
            key={k}
            role="radio"
            aria-checked={metric === k}
            onClick={() => setMetric(k)}
            className={`rounded-full border px-3 py-1.5 text-xs font-medium transition ${
              metric === k ? "border-vermilion bg-vermilion/10 text-vermilion" : "border-line text-ink-soft hover:border-ink hover:text-ink"
            }`}
          >
            {METRICS[k].label}
          </button>
        ))}
      </div>

      <div className="mt-5 grid gap-8 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <figure>
          <div ref={box} className="relative" onPointerLeave={() => setHover(null)}>
            <svg
              viewBox={`0 0 ${vw} ${vh}`}
              className="h-auto w-full max-h-[72vh]"
              role="group"
              aria-label={`Map of Indian states and union territories coloured by ${M.label.toLowerCase()}`}
            >
              {data.states.map((s) => (
                <path
                  key={s.name}
                  d={s.path}
                  fill={fill(s)}
                  stroke="var(--color-paper-card)"
                  strokeWidth={1.2}
                  strokeLinejoin="round"
                  tabIndex={0}
                  role="button"
                  aria-pressed={selected === s.name}
                  aria-label={`${s.name}: ${fmtValue(s, metric)}`}
                  className="cursor-pointer outline-none transition-[filter] hover:brightness-110 focus-visible:brightness-110"
                  onPointerMove={(e) => place(s.name, e.clientX, e.clientY)}
                  onFocus={(e) => {
                    const r = (e.currentTarget as SVGPathElement).getBoundingClientRect();
                    place(s.name, r.left + r.width / 2, r.top + r.height / 2);
                  }}
                  onBlur={() => setHover(null)}
                  onClick={() => setSelected(s.name)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setSelected(s.name);
                    }
                  }}
                />
              ))}
              {/* outline the selected / hovered state on top so its edge is never hidden by a neighbour */}
              {[sel, hov].map(
                (s, i) =>
                  s && (
                    <path
                      key={`ring-${i}`}
                      d={s.path}
                      fill="none"
                      stroke="var(--color-ink)"
                      strokeWidth={i === 0 ? 1.8 : 1.2}
                      strokeOpacity={i === 0 ? 0.9 : 0.55}
                      pointerEvents="none"
                    />
                  ),
              )}
            </svg>

            {hover && hov && (
              <div
                role="presentation"
                className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-[calc(100%+12px)] whitespace-nowrap rounded-lg border border-line bg-paper-card px-3 py-2 shadow-[0_6px_20px_-8px_rgba(23,20,15,0.35)]"
                style={{ left: Math.min(Math.max(hover.x, 90), (box.current?.clientWidth ?? 400) - 90), top: hover.y }}
              >
                <div className="text-sm font-semibold text-ink">{fmtValue(hov, metric)}</div>
                <div className="text-xs text-ink-mute">{hov.name}</div>
                {metric === "entities" && hov.entities > 0 && (
                  <div className="text-xs text-ink-mute">{Math.round(share(hov) * 100)}% with 2+ sources</div>
                )}
              </div>
            )}
          </div>

          <figcaption className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-ink-mute">
            <span className="font-medium text-ink-soft">{M.label}</span>
            {legend.map((l, i) => (
              <span key={l} className="inline-flex items-center gap-1.5">
                <span className="inline-block h-2.5 w-4 rounded-sm" style={{ background: RAMP[i] }} />
                {l}
              </span>
            ))}
            {metric === "share" && (
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block h-2.5 w-4 rounded-sm" style={{ background: NO_RATE }} />
                under {MIN_FOR_SHARE} entities
              </span>
            )}
          </figcaption>
        </figure>

        {/* selection panel */}
        {sel && (
          <aside className="rounded-2xl border border-line bg-paper-card p-5 lg:self-start" aria-live="polite">
            <div className="eyebrow">Selected</div>
            <h3 className="mt-1 font-display text-2xl font-semibold text-ink">{sel.name}</h3>
            <dl className="mt-3 grid grid-cols-2 gap-3 border-y border-line py-3">
              <div>
                <dt className="text-xs text-ink-mute">Entities</dt>
                <dd className="text-xl font-semibold text-ink">{nf.format(sel.entities)}</dd>
              </div>
              <div>
                <dt className="text-xs text-ink-mute">With 2+ sources</dt>
                <dd className="text-xl font-semibold text-ink">
                  {nf.format(sel.corroborated)}
                  <span className="ml-1 text-xs font-normal text-ink-mute">{sel.entities ? `${Math.round(share(sel) * 100)}%` : ""}</span>
                </dd>
              </div>
            </dl>
            {sel.top.length > 0 && (
              <>
                <div className="mt-4 text-xs font-medium text-ink-mute">Top destinations</div>
                <ul className="mt-1.5 space-y-1">
                  {sel.top.map((t) => (
                    <li key={t.slug} className="flex items-baseline justify-between gap-3 text-sm">
                      <Link href={`/city/${t.slug}`} className="truncate text-ink hover:text-vermilion hover:underline">
                        {t.name}
                      </Link>
                      <span className="font-mono text-xs tabular-nums text-ink-mute">{nf.format(t.n)}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
            {Object.keys(sel.kinds).length > 0 && (
              <p className="mt-4 text-xs text-ink-mute">
                {Object.entries(sel.kinds)
                  .slice(0, 4)
                  .map(([k, n]) => `${kindLabel(k)} ${nf.format(n)}`)
                  .join(" · ")}
              </p>
            )}
          </aside>
        )}
      </div>

      <details className="mt-6 text-sm">
        <summary className="cursor-pointer text-xs font-medium text-ink-mute hover:text-ink">View all states as a table</summary>
        <table className="mt-2 w-full text-left text-xs">
          <caption className="sr-only">Entities and corroboration by state or union territory</caption>
          <thead>
            <tr className="border-b border-line text-ink-mute">
              <th className="py-1.5 font-medium">State / UT</th>
              <th className="py-1.5 text-right font-medium">Entities</th>
              <th className="py-1.5 text-right font-medium">With 2+ sources</th>
              <th className="py-1.5 text-right font-medium">Share</th>
            </tr>
          </thead>
          <tbody className="tabular-nums">
            {ranked.map((s) => (
              <tr key={s.name} className="border-b border-line/60">
                <td className="py-1.5">
                  <button onClick={() => setSelected(s.name)} className="text-left text-ink-soft hover:text-ink hover:underline">
                    {s.name}
                  </button>
                </td>
                <td className="py-1.5 text-right text-ink">{nf.format(s.entities)}</td>
                <td className="py-1.5 text-right text-ink-soft">{nf.format(s.corroborated)}</td>
                <td className="py-1.5 text-right text-ink-soft">{s.entities ? `${Math.round(share(s) * 100)}%` : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}
