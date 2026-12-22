import { describe, expect, it } from "vitest";
import { compactRow, listNote, MAX_CLAIMS_PER_SOURCE, MAX_SOURCES_IN_DETAIL, shapeDetail } from "../src/shape";
import type { PlaceDetail, PlaceRow } from "../src/types";

const row: PlaceRow = {
  slug: "hawa-mahal",
  name: "Hawa Mahal",
  entity_type: "poi",
  category: "attraction",
  city: "jaipur",
  country: "India",
  lat: 26.9,
  lng: 75.8,
  sources: 3,
  score: 0.59,
  trust: { sources: 3, platforms: 2, latest_source: "2026-10-16", score: 0.666 },
  freshness: { label: "fresh", age_days: 10, score: 1 },
};

describe("compactRow", () => {
  it("rounds trust and drops null fields", () => {
    const r = compactRow({ ...row, lat: null, lng: null });
    expect(r.trust.score).toBe(0.67);
    expect(r.trust.sources).toBe(3);
    expect("lat" in r).toBe(false);
    expect(r.freshness).toBe("fresh");
  });

  it("includes distance_km only when present", () => {
    expect("distance_km" in compactRow(row)).toBe(false);
    expect(compactRow({ ...row, distance_km: 3.456 }).distance_km).toBe(3.5);
  });
});

describe("shapeDetail", () => {
  const detail: PlaceDetail = {
    ...row,
    evidence: [
      {
        source: { platform: "youtube", title: "T1", url: "u1", creator: "C1", upload_date: "2026-10-16" },
        stance: "recommended",
        strength: 0.9,
        confidence: 0.9,
        claims: [
          { field: "tip", value: "bring a stick", evidence: "you should bring a stick", timestamp_seconds: 1008 },
          { field: "tip", value: "bring a stick", evidence: "dup", timestamp_seconds: 9 }, // duplicate fact
        ],
      },
      {
        source: { platform: "blog", title: "T2", url: "u2" },
        strength: 0.2,
        claims: [{ field: "fee", value: "50 INR", evidence: "entry is 50" }],
      },
    ],
  };

  it("maps the claim's `evidence` field to `quote` and keeps the timestamp", () => {
    const s = shapeDetail(detail, { full_evidence: true });
    const firstClaim = s.sources[0]!.claims[0]!;
    expect(firstClaim.quote).toBe("you should bring a stick");
    expect(firstClaim.timestamp_seconds).toBe(1008);
  });

  it("dedupes facts by field+value", () => {
    const s = shapeDetail(detail);
    const stickFacts = s.facts.filter((f) => f.value === "bring a stick");
    expect(stickFacts).toHaveLength(1);
  });

  it("orders sources by strength desc", () => {
    const s = shapeDetail(detail);
    expect(s.sources[0]!.platform).toBe("youtube"); // strength 0.9 before 0.2
  });

  it("sets teaser from meta.full_evidence", () => {
    expect(shapeDetail(detail, { full_evidence: false }).teaser).toBe(true);
    expect(shapeDetail(detail, { full_evidence: true }).teaser).toBe(false);
  });

  it("caps sources and claims per source", () => {
    const many = {
      ...detail,
      evidence: Array.from({ length: 20 }, (_, i) => ({
        source: { platform: "youtube", title: `t${i}`, url: `u${i}` },
        strength: 1,
        claims: Array.from({ length: 20 }, (_, j) => ({ field: `f${i}`, value: `v${i}-${j}` })),
      })),
    } as PlaceDetail;
    const s = shapeDetail(many);
    expect(s.sources.length).toBeLessThanOrEqual(MAX_SOURCES_IN_DETAIL);
    expect(s.sources[0]!.claims.length).toBeLessThanOrEqual(MAX_CLAIMS_PER_SOURCE);
  });
});

describe("listNote", () => {
  it("describes ambiguous candidates", () => {
    const note = listNote({ ambiguous: true, candidates: [{ city: "a", slug: "s", name: "n" }] });
    expect(note).toContain("Ambiguous");
    expect(note).toContain("a");
  });
  it("reports a resolved city", () => {
    expect(listNote({ resolved_city: "jaipur" })).toContain("jaipur");
  });
  it("is undefined when nothing notable", () => {
    expect(listNote({ count: 3 })).toBeUndefined();
  });
});
