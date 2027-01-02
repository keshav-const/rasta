import type { MetadataRoute } from "next";
import { readFileSync } from "node:fs";
import path from "node:path";
import { SITE_URL } from "@/lib/site";

// Built once at build time (no request-time API), from the same map snapshot the /map page
// uses: every city with a mapped place, and the best-scored places (slugs are unique only per
// city, so place URLs carry ?city=). Regenerates whenever the snapshot is re-exported.
type P = { s: string; c: string; sc: number; src: number };

export default function sitemap(): MetadataRoute.Sitemap {
  const now = new Date();
  const pages = ["", "/map", "/explore", "/provenance", "/developers", "/developers/pricing", "/developers/docs"];
  const out: MetadataRoute.Sitemap = pages.map((p) => ({
    url: `${SITE_URL}${p}`,
    lastModified: now,
    changeFrequency: p === "" ? "daily" : "weekly",
    priority: p === "" ? 1 : 0.7,
  }));

  let points: P[] = [];
  try {
    const raw = readFileSync(path.join(process.cwd(), "public/data/poi-points.json"), "utf8");
    points = (JSON.parse(raw) as { points: P[] }).points;
  } catch {
    return out; // snapshot missing: static pages only
  }

  const cities = new Set(points.map((p) => p.c));
  for (const c of cities) {
    out.push({ url: `${SITE_URL}/city/${encodeURIComponent(c)}`, lastModified: now, changeFrequency: "weekly", priority: 0.6 });
  }
  const best = [...points].sort((a, b) => b.src - a.src || b.sc - a.sc).slice(0, 20000);
  for (const p of best) {
    out.push({
      url: `${SITE_URL}/poi/${encodeURIComponent(p.s)}?city=${encodeURIComponent(p.c)}`,
      lastModified: now,
      changeFrequency: "monthly",
      priority: 0.4,
    });
  }
  return out;
}
