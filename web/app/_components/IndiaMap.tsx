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

type P = { n: string; s: string; c: string; t: string; k: string | null; la: number; lo: number; src: number; sc: number };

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

    for (const p of points) {
      if (corroborated && p.src < 2) continue;
      const k = (p.k ?? "").toLowerCase();
      if (cats.length && !cats.some((c) => k.includes(c))) continue;
      shown++;
      const radius = 2.4 + Math.min(Math.sqrt(p.src), 3) * 1.5;
      const marker = L.circleMarker([p.la, p.lo], {
        renderer: rendererRef.current!,
        radius,
        stroke: false,
        fillColor: p.src >= 2 ? "#ea4e1b" : "#e8743f",
        fillOpacity: 0.4,
      });
      marker.bindTooltip(`${p.n} · ${pretty(p.c)}${p.src >= 2 ? ` · ${p.src} sources` : ""}`, {
        direction: "top",
        offset: [0, -2],
      });
      marker.on("mouseover", () => marker.setStyle({ stroke: true, color: "#17140f", weight: 1.2, fillOpacity: 0.9 }));
      marker.on("mouseout", () => marker.setStyle({ stroke: false, fillOpacity: 0.4 }));
      marker.on("click", () => router.push(`/poi/${encodeURIComponent(p.s)}?city=${encodeURIComponent(p.c)}`));
      group.addLayer(marker);
    }
    group.addTo(map);
    layerRef.current = group;
    setVisible(shown);
  }, [filter, corroborated, router]);

  // Init the map once.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const L = await import("leaflet");
      LRef.current = L;
      if (cancelled || !ref.current || mapRef.current) return;
      const map = L.map(ref.current, {
        center: [22.5, 80.5],
        zoom: 5,
        minZoom: 4,
        maxZoom: 16,
        scrollWheelZoom: true,
        attributionControl: true,
        zoomControl: true,
      });
      map.setMaxBounds([
        [2, 64],
        [38, 99],
      ]);
      L.tileLayer("https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png", {
        subdomains: "abcd",
        maxZoom: 19,
        attribution:
          '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; <a href="https://carto.com/attributions">CARTO</a>',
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
  }, [renderLayer]);

  // Load the points snapshot once (lazy — it's ~1MB, so never on the server bundle).
  useEffect(() => {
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
  }, [renderLayer]);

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
