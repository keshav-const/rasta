"use client";

import { useRef, useState } from "react";

// Horizontal bar rows for the provenance page (see docs: dataviz method).
// - One baseline, bars <= 14px thick with a 4px rounded data-end, square at the baseline.
// - Color carries ONE job per chart: `emphasis` rows take the accent, the rest the
//   de-emphasis gray (or, in "meter" mode, every row is a share against its own whole and
//   the unfilled track is a lighter step of the same hue).
// - Every row prints its figure (so the sub-3:1 gray is never the only way to read a value),
//   the tooltip repeats it with the share on hover AND keyboard focus, and a table view
//   twin sits under every chart.

export type BarRow = {
  label: string;
  value: number;
  /** Meter mode: the whole this row's value is a share of. */
  of?: number;
  emphasis?: boolean;
  /** Extra tooltip line, e.g. "1,571 of 9,914". */
  note?: string;
};

const ACCENT = "var(--color-vermilion)"; // #ea4e1b — 3.53:1 on paper-card (validated)
const MUTED = "#b5aa96"; // de-emphasis gray, 2.16:1 — relieved by printed figures + table
const TRACK = "var(--color-vermilion-soft)";

const nf = new Intl.NumberFormat("en-IN");
// Whole percents throughout; one decimal only below 1% so a small non-zero share never reads "0%".
const pct = (x: number) => (x > 0 && x < 0.01 ? `${(x * 100).toFixed(1)}%` : `${Math.round(x * 100)}%`);

export function BarRows({
  rows,
  caption,
  mode = "magnitude",
  valueHeader = "Count",
}: {
  rows: BarRow[];
  caption: string;
  mode?: "magnitude" | "meter";
  valueHeader?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [tip, setTip] = useState<{ i: number; x: number; y: number } | null>(null);
  const total = rows.reduce((s, r) => s + r.value, 0);
  const max = Math.max(1, ...rows.map((r) => (mode === "meter" ? 1 : r.value)));

  const show = (i: number, el: HTMLElement, clientX?: number) => {
    const b = box.current?.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    if (!b) return;
    setTip({ i, x: (clientX ?? r.left + r.width / 2) - b.left, y: r.top - b.top });
  };

  const share = (r: BarRow) => (mode === "meter" ? r.value / Math.max(1, r.of ?? 1) : r.value / Math.max(1, total));
  const t = tip ? rows[tip.i] : undefined;

  return (
    <figure>
      <div ref={box} className="relative" onPointerLeave={() => setTip(null)}>
        <ul className="space-y-1.5" aria-label={caption}>
          {rows.map((r, i) => {
            const frac = mode === "meter" ? share(r) : r.value / max;
            const figure = mode === "meter" ? pct(share(r)) : nf.format(r.value);
            return (
              <li
                key={r.label}
                tabIndex={0}
                aria-label={`${r.label}: ${figure}${mode === "meter" ? "" : `, ${pct(share(r))} of total`}${r.note ? `, ${r.note}` : ""}`}
                onPointerMove={(e) => show(i, e.currentTarget, e.clientX)}
                onFocus={(e) => show(i, e.currentTarget)}
                onBlur={() => setTip(null)}
                className="group grid cursor-default grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 rounded-md px-1.5 py-1 outline-none transition-colors hover:bg-paper-soft/60 focus-visible:bg-paper-soft focus-visible:ring-1 focus-visible:ring-ink/30 sm:grid-cols-[minmax(6.5rem,9rem)_1fr_3.5rem]"
              >
                {/* narrow: name + figure on one line, bar full-width below; sm+: one row */}
                <span className="col-start-1 row-start-1 truncate text-sm text-ink-soft">{r.label}</span>
                <span className="col-start-2 row-start-1 text-right font-mono text-xs tabular-nums text-ink sm:col-start-3">
                  {figure}
                </span>
                <span className="col-span-2 row-start-2 flex items-center sm:col-span-1 sm:col-start-2 sm:row-start-1">
                  <span
                    className="relative block h-3.5 flex-1 overflow-hidden"
                    style={mode === "meter" ? { background: TRACK, borderRadius: 4 } : undefined}
                  >
                    <span
                      className="absolute inset-y-0 left-0 transition-[filter] group-hover:brightness-110"
                      style={{
                        width: `${Math.max(frac > 0 ? 0.6 : 0, frac * 100)}%`,
                        background: mode === "meter" || r.emphasis ? ACCENT : MUTED,
                        borderRadius: mode === "meter" ? 4 : "0 4px 4px 0",
                      }}
                    />
                  </span>
                </span>
              </li>
            );
          })}
        </ul>

        {tip && t && (
          <div
            role="presentation"
            className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-lg border border-line bg-paper-card px-3 py-2 shadow-[0_6px_20px_-8px_rgba(23,20,15,0.35)]"
            style={{ left: Math.min(Math.max(tip.x, 70), (box.current?.clientWidth ?? 300) - 70), top: tip.y - 6 }}
          >
            <div className="text-sm font-semibold text-ink">
              {mode === "meter" ? pct(share(t)) : nf.format(t.value)}
              {mode !== "meter" && <span className="font-normal text-ink-mute"> · {pct(share(t))}</span>}
            </div>
            <div className="text-xs text-ink-mute">{t.label}</div>
            {t.note && <div className="text-xs text-ink-mute">{t.note}</div>}
          </div>
        )}
      </div>

      <details className="mt-4 text-sm">
        <summary className="cursor-pointer text-xs font-medium text-ink-mute hover:text-ink">View as table</summary>
        <table className="mt-2 w-full text-left text-xs">
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr className="border-b border-line text-ink-mute">
              <th className="py-1.5 font-medium">Row</th>
              <th className="py-1.5 text-right font-medium">{valueHeader}</th>
              <th className="py-1.5 text-right font-medium">{mode === "meter" ? "Of" : "Share"}</th>
            </tr>
          </thead>
          <tbody className="tabular-nums">
            {rows.map((r) => (
              <tr key={r.label} className="border-b border-line/60">
                <td className="py-1.5 text-ink-soft">{r.label}</td>
                <td className="py-1.5 text-right text-ink">{nf.format(r.value)}</td>
                <td className="py-1.5 text-right text-ink-soft">
                  {mode === "meter" ? `${nf.format(r.of ?? 0)} (${pct(share(r))})` : pct(share(r))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}
