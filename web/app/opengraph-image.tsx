import { ImageResponse } from "next/og";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

// Default share card for every page that doesn't define its own. Built at build time; the
// right half is the homepage's coverage atlas (web/data/hero-atlas.json), one dot per cell,
// so the picture is the graph's real coverage rather than stock art.
export const alt = "Khoj — India's places & living culture, with receipts";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

type Atlas = { cols: number; rows: number; cells: [number, number, number, number][] };

export default async function Image() {
  const atlas = JSON.parse(await readFile(join(process.cwd(), "data/hero-atlas.json"), "utf8")) as Atlas;
  const W = 470;
  const step = W / atlas.cols;
  const H = step * atlas.rows * 0.92;
  const dots = atlas.cells.map(([c, r, n, corr]) => {
    const d = n === 0 ? 2 : Math.min(step * 0.95, 3 + Math.sqrt(n) * 1.1);
    return (
      <div
        key={`${c}-${r}`}
        style={{
          position: "absolute",
          left: c * step * 0.92 + 20,
          top: r * step * 0.92,
          width: d,
          height: d,
          borderRadius: 9999,
          background: n === 0 ? "#d9cfbd" : corr > 0 ? "#ea4e1b" : "#e8743f",
          opacity: n === 0 ? 1 : 0.85,
        }}
      />
    );
  });

  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", background: "#f4eee3", padding: 64 }}>
        <div style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", width: 620 }}>
          <div style={{ display: "flex", fontSize: 30, color: "#ea4e1b", fontWeight: 700, letterSpacing: 2 }}>KHOJ</div>
          <div style={{ display: "flex", flexDirection: "column" }}>
            <div style={{ fontSize: 66, lineHeight: 1.05, color: "#17140f", fontWeight: 700 }}>
              India&apos;s places &amp; living culture, with receipts.
            </div>
            <div style={{ marginTop: 28, fontSize: 28, lineHeight: 1.35, color: "#322c22" }}>
              A provenance-first API. Every place cites its independent sources.
            </div>
          </div>
          <div style={{ display: "flex", fontSize: 22, color: "#7c7362" }}>Cultural data API for India</div>
        </div>
        <div style={{ position: "relative", display: "flex", width: W + 40, height: Math.min(H, 502) }}>{dots}</div>
      </div>
    ),
    { ...size },
  );
}
