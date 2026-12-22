"use client";

import Image from "next/image";
import { useEffect, useState } from "react";
import { useReducedMotion } from "motion/react";

// Museum "plate": a single framed, captioned exhibit image that slowly cross-fades through a
// set of monuments — like a catalogue plate, not full-bleed wallpaper. Each frame carries a
// gallery label (plate number + title). Reduced-motion holds one still frame.
const PLATES = [
  { src: "/hero/taj-mahal.jpg", title: "Taj Mahal", place: "Agra" },
  { src: "/hero/hampi.jpg", title: "Hampi", place: "Karnataka" },
  { src: "/hero/golden-temple.jpg", title: "Golden Temple", place: "Amritsar" },
  { src: "/hero/mysore-palace.jpg", title: "Mysore Palace", place: "Karnataka" },
  { src: "/hero/humayun.jpg", title: "Humayun’s Tomb", place: "Delhi" },
  { src: "/hero/jama-masjid.jpg", title: "Jama Masjid", place: "Delhi" },
];

export default function HeroPlate() {
  const [i, setI] = useState(0);
  const reduce = useReducedMotion();
  useEffect(() => {
    if (reduce) return;
    const t = setInterval(() => setI((p) => (p + 1) % PLATES.length), 5200);
    return () => clearInterval(t);
  }, [reduce]);

  const cur = PLATES[i]!;

  return (
    <figure className="relative m-0">
      {/* frame */}
      <div className="relative aspect-[4/5] overflow-hidden rounded-[2px] border border-ink/15 bg-paper-soft shadow-[0_50px_90px_-45px_rgba(23,20,15,0.55)] ring-1 ring-ink/5">
        {PLATES.map((p, idx) => (
          <Image
            key={p.src}
            src={p.src}
            alt=""
            aria-hidden="true"
            fill
            priority={idx === 0}
            sizes="(max-width: 1024px) 100vw, 40vw"
            className={`object-cover transition-opacity ${reduce ? "" : "duration-[1400ms] ease-in-out"} ${
              idx === i ? "opacity-100" : "opacity-0"
            }`}
          />
        ))}
        {/* faint inner vignette so the caption sits legibly */}
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-ink/55 via-transparent to-transparent" />
        {/* gallery label */}
        <figcaption className="absolute inset-x-0 bottom-0 flex items-end justify-between gap-3 p-4">
          <div className="text-paper">
            <div className="font-display text-lg font-semibold leading-tight drop-shadow-sm">{cur.title}</div>
            <div className="text-xs uppercase tracking-[0.18em] text-paper/80">{cur.place}</div>
          </div>
          <div className="shrink-0 font-mono text-[10px] uppercase tracking-[0.2em] text-paper/70">
            Plate {String(i + 1).padStart(2, "0")} / {String(PLATES.length).padStart(2, "0")}
          </div>
        </figcaption>
      </div>
      {/* plate mount shadow line */}
      <div className="mx-6 h-3 rounded-b-[40%] bg-ink/10 blur-md" aria-hidden="true" />
    </figure>
  );
}
