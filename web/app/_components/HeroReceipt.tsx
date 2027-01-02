"use client";

import Link from "next/link";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useState } from "react";

// The hero's "receipt": a real, well-corroborated place from the live API, printed as a till
// receipt that lists the independent sources behind it, pinned to where the place sits on the
// atlas. It deals through a few places on a timer (paused on hover/focus, off for reduced
// motion); the number buttons pick one directly. Rendered over HeroAtlas's SVG, sharing its
// viewBox so the pin and leader line land on the right dot.

export type ReceiptItem = {
  slug: string;
  city: string;
  name: string;
  label: string; // "Temple · Vaikom"
  lat: number | null;
  lng: number | null;
  sources: number;
  platforms: number;
  lines: { platform: string; who: string; stance: string }[];
  quote: { text: string; from: string } | null;
};
type Pinned = ReceiptItem & { xy: [number, number] };

const CYCLE_MS = 6500;
// Where the receipt's top-left corner sits, as a fraction of the atlas (the Bay of Bengal).
const BOX_X = 0.53;
const BOX_Y = 0.5;

export default function HeroReceipt({ items, width, height }: { items: Pinned[]; width: number; height: number }) {
  const [i, setI] = useState(0);
  const [hold, setHold] = useState(false);
  const reduce = useReducedMotion();

  useEffect(() => {
    if (reduce || hold || items.length < 2) return;
    const t = setTimeout(() => setI((v) => (v + 1) % items.length), CYCLE_MS);
    return () => clearTimeout(t);
  }, [i, hold, reduce, items.length]);

  const cur = items[i];
  if (!cur) return null;

  const [px, py] = cur.xy;
  const bx = width * BOX_X;
  const by = height * BOX_Y;
  // Leader: from the pin to the nearest edge of the receipt.
  const ax = px < bx ? bx : Math.min(px, width * 0.94);
  const ay = px < bx ? Math.min(Math.max(py, by + 18), by + 140) : by;

  return (
    <div onMouseEnter={() => setHold(true)} onMouseLeave={() => setHold(false)} onFocus={() => setHold(true)} onBlur={() => setHold(false)}>
      {/* pin + leader, in the atlas's own coordinates */}
      <svg viewBox={`0 0 ${width.toFixed(1)} ${height}`} className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden="true">
        <motion.line
          key={`l-${i}`}
          x1={px}
          y1={py}
          x2={ax}
          y2={ay}
          stroke="var(--color-ink)"
          strokeWidth={1}
          strokeDasharray="3 3"
          initial={reduce ? false : { pathLength: 0, opacity: 0 }}
          animate={{ pathLength: 1, opacity: 0.55 }}
          transition={{ duration: 0.6, ease: "easeOut" }}
          className="hidden sm:block"
        />
        <motion.g initial={false} animate={{ x: px, y: py }} transition={reduce ? { duration: 0 } : { type: "spring", stiffness: 120, damping: 18 }}>
          {!reduce && (
            <circle r={8} fill="none" stroke="var(--color-vermilion)" strokeWidth={2} className="atlas-ping" />
          )}
          <circle r={9} fill="var(--color-paper)" />
          <circle r={6} fill="var(--color-vermilion)" />
        </motion.g>
      </svg>

      {/* the receipt */}
      {/* sm+: top-left corner at (BOX_X, BOX_Y) of the atlas; phones: stacked below the map */}
      <div className="mt-4 sm:absolute sm:left-[53%] sm:top-[50%] sm:mt-0 sm:w-[49%]">
        <div>
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={cur.slug + cur.city}
              initial={reduce ? false : { clipPath: "inset(0 0 100% 0)", y: -6 }}
              animate={{ clipPath: "inset(0 0 0% 0)", y: 0 }}
              exit={reduce ? undefined : { opacity: 0, y: 8, transition: { duration: 0.25 } }}
              transition={{ duration: 0.75, ease: [0.3, 0.7, 0.2, 1] }}
              className="drop-shadow-[0_18px_22px_rgba(23,20,15,0.2)]"
            >
              <Link
                href={`/poi/${cur.slug}?city=${encodeURIComponent(cur.city)}`}
                className="receipt block rotate-[1.2deg] bg-paper-card px-4 pb-6 pt-3.5 font-mono text-[11.5px] leading-relaxed text-ink transition hover:rotate-0"
              >
                <div className="flex justify-between text-[10.5px] uppercase tracking-[0.18em] text-ink-mute">
                  <span>Khoj · receipt</span>
                  <span>No. {String(i + 1).padStart(4, "0")}</span>
                </div>
                <div className="mt-3 font-display text-xl font-semibold leading-tight tracking-normal">{cur.name}</div>
                <div className="mt-0.5 text-[10px] uppercase tracking-[0.16em] text-ink-mute">{cur.label}</div>

                <ul className="mt-3 space-y-1 border-y border-dashed border-ink/25 py-2.5">
                  {cur.lines.map((l, k) => (
                    <li key={k} className="flex gap-3">
                      <span className="w-[4.6rem] shrink-0 uppercase text-ink-mute">{l.platform}</span>
                      <span className="min-w-0 flex-1 truncate">{l.who}</span>
                      <span className="shrink-0 text-ink-mute">{l.stance === "recommended" ? "✓" : "·"}</span>
                    </li>
                  ))}
                  {cur.sources > cur.lines.length && (
                    <li className="text-ink-mute">+ {cur.sources - cur.lines.length} more</li>
                  )}
                </ul>

                {cur.quote && (
                  <p className="mt-2.5 font-sans text-[12.5px] italic leading-snug text-ink-soft">
                    “{cur.quote.text}”<span className="not-italic text-ink-mute"> — {cur.quote.from}</span>
                  </p>
                )}

                <div className={`flex items-end justify-between uppercase ${cur.quote ? "mt-3 border-t border-dashed border-ink/25 pt-2.5" : "mt-2.5"}`}>
                  <span>Sources</span>
                  <span className="font-display text-2xl font-semibold leading-none tracking-normal">{cur.sources}</span>
                </div>
                <div className="flex justify-between uppercase text-ink-mute">
                  <span>Independent platforms</span>
                  <span>{cur.platforms}</span>
                </div>
              </Link>
            </motion.div>
          </AnimatePresence>

          {items.length > 1 && (
            <div className="mt-2 flex" role="group" aria-label="Choose a receipt">
              {items.map((it, k) => (
                <button
                  key={it.slug + it.city}
                  type="button"
                  onClick={() => setI(k)}
                  aria-label={`Show ${it.name}`}
                  aria-current={k === i || undefined}
                  className="group flex h-8 items-center px-1"
                >
                  {/* 32px-tall hit area around a 6px pill */}
                  <span
                    className={`block h-1.5 rounded-full transition-all ${k === i ? "w-6 bg-vermilion" : "w-1.5 bg-ink/25 group-hover:bg-ink/50"}`}
                  />
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
