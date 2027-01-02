"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import "leaflet/dist/leaflet.css";
import { MAP_FILTERS, pretty } from "@/lib/display";

// India-wide density map of every geocoded entity in the graph. Points come from a static
// snapshot (web/public/data/poi-points.json — the public API caps at 100 rows/page, so an
// all-India map can't be paged at load time; regenerate with scripts/export_map_points.py).
// Rendered on a Leaflet CANVAS renderer so ~9k translucent dots stay smooth; overlapping
// vermilion dots read as heat. Fully interactive: hover for a label, click through to the
// entity, and filter by category / corroboration in-browser.

// `ap` = approximate: the geocoder could only place it at its city's centre (attributes
// .geo_precision). Those share one spot, so they're fanned out on a small spiral around it and
// drawn as hollow rings: the density is real, the exact position is not claimed.
type P = { n: string; s: string; c: string; t: string; k: string | null; la: number; lo: number; src: number; sc: number; ap?: 1 };

const GOLDEN = Math.PI * (3 - Math.sqrt(5));
/** Offset the i-th point sharing a spot onto a sunflower spiral (~250 m steps). */
function fan(la: number, lo: number, i: number): [number, number] {
  if (i === 0) return [la, lo];
  const r = 0.0025 * Math.sqrt(i);
  const a = i * GOLDEN;
  return [la + r * Math.sin(a), lo + (r * Math.cos(a)) / Math.cos((la * Math.PI) / 180)];
}

const nf = new Intl.NumberFormat("en-IN");

export default function IndiaMap() {
  const ref = useRef<HTMLDivElement>(null);
  const router = useRouter();
  // Leaflet handles stored on refs so the init effect runs once and later effects reuse them.
  const LRef = useRef<typeof import("leaflet") | null>(null);
  const mapRef = useRef<import("leaflet").Map | null>(null);
  const rendererRef = useRef<import("leaflet").Canvas | null>(null);
  const layerRef = useRef<import("leaflet").LayerGroup | null>(null);

  const pointsRef = useRef<P[] | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [err, setErr] = useState(false);
  const [filter, setFilter] = useState("all");
  const [corroborated, setCorroborated] = useState(false);
  const [visible, setVisible] = useState(0);
  // Nothing (Leaflet, tiles, the ~3 MB points snapshot) loads until the map nears the viewport:
  // on the homepage it sits below the fold, and most visitors never scroll that far.
  const [inView, setInView] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || inView) return;
    const io = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && setInView(true), {
      rootMargin: "400px",
    });
    io.observe(el);
    return () => io.disconnect();
  }, [inView]);

  const renderLayer = useCallback(() => {
    const L = LRef.current;
    const map = mapRef.current;
    const points = pointsRef.current;
    if (!L || !map || !points) return;
    if (!rendererRef.current) rendererRef.current = L.canvas({ padding: 0.5 });

    if (layerRef.current) {
      layerRef.current.remove();
      layerRef.current = null;
    }
    const group = L.layerGroup();
    const grp = MAP_FILTERS.find((f) => f.key === filter);
    const cats = grp?.cats ?? [];
    let shown = 0;
    const seen = new Map<string, number>(); // spot -> points already drawn there

    for (const p of points) {
      if (corroborated && p.src < 2) continue;
      const k = (p.k ?? "").toLowerCase();
      if (cats.length && !cats.some((c) => k.includes(c))) continue;
      shown++;
      const radius = 2.4 + Math.min(Math.sqrt(p.src), 3) * 1.5;
      const spot = `${p.la},${p.lo}`;
      const nth = seen.get(spot) ?? 0;
      seen.set(spot, nth + 1);
      const color = p.src >= 2 ? "#ea4e1b" : "#e8743f";
      const base = p.ap
        ? { stroke: true, color, weight: 1.2, opacity: 0.75, fillOpacity: 0.06 }
        : { stroke: false, fillOpacity: 0.4 };
      const marker = L.circleMarker(fan(p.la, p.lo, nth), {
        renderer: rendererRef.current!,
        radius,
        fillColor: color,
        ...base,
      });
      marker.bindTooltip(
        `${p.n} · ${pretty(p.c)}${p.src >= 2 ? ` · ${p.src} sources` : ""}${p.ap ? " · approximate location" : ""}`,
        { direction: "top", offset: [0, -2] },
      );
      marker.on("mouseover", () => marker.setStyle({ stroke: true, color: "#17140f", weight: 1.2, opacity: 1, fillOpacity: 0.9 }));
      marker.on("mouseout", () => marker.setStyle({ color, ...base }));
      marker.on("click", () => router.push(`/poi/${encodeURIComponent(p.s)}?city=${encodeURIComponent(p.c)}`));
      group.addLayer(marker);
    }
    group.addTo(map);
    layerRef.current = group;
    setVisible(shown);
  }, [filter, corroborated, router]);

  // Init the map once.
  useEffect(() => {
    if (!inView) return;
    let cancelled = false;
    (async () => {
      const L = await import("leaflet");
      LRef.current = L;
      if (cancelled || !ref.current || mapRef.current) return;
      // No initial center/zoom: the map is born directly at the fitted India view. (An initial
      // setView followed by fitBounds loaded a first block of tiles at a different scale that the
      // browser composited separately, leaving a visible rectangular seam.) Fade animation off
      // for the same reason.
      const map = L.map(ref.current, {
        minZoom: 4,
        maxZoom: 16,
        zoomSnap: 0.25,
        scrollWheelZoom: true,
        attributionControl: true,
        fadeAnimation: false,
        zoomControl: false, // re-added top-right so it never covers the count badge
      });
      // Frame all of mainland India + islands, whatever the container size.
      map.fitBounds(
        [
          [6.5, 68.0],
          [35.7, 97.4],
        ],
        { padding: [8, 8], animate: false },
      );
      L.control.zoom({ position: "topright" }).addTo(map);
      map.setMaxBounds([
        [2, 64],
        [38, 99],
      ]);
      // Keyless OpenStreetMap tiles, toned down to a warm paper "atlas" via the
      // `.khoj-atlas-tiles` CSS filter (globals.css) so the vermilion dots carry the colour.
      // (CARTO basemaps now need an API key; Esri's Light Gray canvas ships a visible
      // tile-cache seam over South Asia — both rejected after visual checks.)
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 16,
        className: "khoj-atlas-tiles",
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      }).addTo(map);
      mapRef.current = map;
      if (pointsRef.current) renderLayer();
    })();
    return () => {
      cancelled = true;
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
      }
    };
  }, [renderLayer, inView]);

  // Load the points snapshot once, when the map is near the viewport.
  useEffect(() => {
    if (!inView) return;
    let cancelled = false;
    fetch("/data/poi-points.json")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("fetch"))))
      .then((d: { points: P[] }) => {
        if (cancelled) return;
        pointsRef.current = d.points;
        setLoaded(true);
        renderLayer();
      })
      .catch(() => !cancelled && setErr(true));
    return () => {
      cancelled = true;
    };
  }, [renderLayer, inView]);

  // Re-render the dot layer whenever a filter changes (points/map already there).
  useEffect(() => {
    if (loaded) renderLayer();
  }, [filter, corroborated, loaded, renderLayer]);

  return (
    <div className="relative">
      {/* Filter chips */}
      <div className="mb-3 flex flex-wrap items-center gap-1.5">
        {MAP_FILTERS.map((f) => (
          <button
            key={f.key}
            onClick={() => setFilter(f.key)}
            className={`rounded-full border px-3 py-1.5 text-xs font-medium transition ${
              filter === f.key
                ? "border-vermilion bg-vermilion/10 text-vermilion"
                : "border-line text-ink-soft hover:border-ink hover:text-ink"
            }`}
          >
            {f.label}
          </button>
        ))}
        <button
          onClick={() => setCorroborated((v) => !v)}
          aria-pressed={corroborated}
          className={`ml-1 rounded-full border px-3 py-1.5 text-xs font-medium transition ${
            corroborated ? "border-teal bg-teal/10 text-teal" : "border-line text-ink-soft hover:border-ink hover:text-ink"
          }`}
        >
          {corroborated ? "✓ " : ""}2+ sources only
        </button>
      </div>

      <div className="relative overflow-hidden rounded-2xl border border-line bg-paper-soft">
        <div ref={ref} className="h-[62vh] min-h-[420px] w-full" aria-label="Map of geolocated places across India" />

        {/* count badge */}
        <div className="pointer-events-none absolute left-3 top-3 z-[500] rounded-lg bg-paper-card/90 px-3 py-1.5 font-mono text-xs text-ink shadow-sm ring-1 ring-line backdrop-blur">
          {err ? "map data unavailable" : loaded ? `${nf.format(visible)} places shown` : "loading places…"}
        </div>

        {/* legend */}
        <div className="pointer-events-none absolute bottom-3 left-3 z-[500] rounded-lg bg-paper-card/90 px-3 py-2 text-[11px] text-ink-soft shadow-sm ring-1 ring-line backdrop-blur">
          <div className="flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: "#ea4e1b" }} />
            dot = a place · bigger = more sources · click to open
          </div>
          <div className="mt-1 flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-full border" style={{ borderColor: "#e8743f" }} />
            ring = approximate (placed at its town&apos;s centre)
          </div>
        </div>

        {!loaded && !err && (
          <div className="absolute inset-0 z-[400] flex items-center justify-center bg-paper-soft/60">
            <div className="h-6 w-6 animate-spin rounded-full border-2 border-ink/20 border-t-vermilion" />
          </div>
        )}
      </div>
    </div>
  );
}
