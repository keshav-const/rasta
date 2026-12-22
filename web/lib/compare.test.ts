import { describe, it, expect } from "vitest";
import {
  compareHref,
  decodeEntities,
  haversineKm,
  parseRef,
  parseRefs,
  platformCounts,
  sharedSources,
  shortUrl,
  MAX_COMPARE,
} from "./compare";
import type { Evidence, PlaceDetail } from "./khoj";

const ev = (platform: string, url: string | null, title = "t"): Evidence => ({
  source: { platform, title, url, creator: null, upload_date: null },
  stance: "positive",
  strength: null,
  confidence: null,
  claims: [],
});
const place = (slug: string, evidence: Evidence[]): PlaceDetail =>
  ({ slug, name: slug, evidence }) as unknown as PlaceDetail;

describe("parseRef", () => {
  it("parses slug and slug@city", () => {
    expect(parseRef("hawa-mahal@jaipur")).toEqual({ slug: "hawa-mahal", city: "jaipur" });
    expect(parseRef(" Amber-Fort ")).toEqual({ slug: "amber-fort" });
  });
  it("rejects junk instead of throwing", () => {
    for (const bad of ["", "@jaipur", "a@b@c", "../etc", "has space", "x@bad city"]) expect(parseRef(bad)).toBeNull();
  });
});

describe("parseRefs", () => {
  it("dedupes, drops invalid, caps at MAX_COMPARE, keeps order", () => {
    const r = parseRefs(["a@x", "a@x", "bad slug", "b", "c@y,d@z"]);
    expect(r.map((x) => x.slug)).toEqual(["a", "b", "c"]);
    expect(r).toHaveLength(MAX_COMPARE);
  });
  it("treats the same slug in different cities as different entities", () => {
    expect(parseRefs(["temple@a", "temple@b"])).toHaveLength(2);
  });
  it("handles undefined and a single string", () => {
    expect(parseRefs(undefined)).toEqual([]);
    expect(parseRefs("a@x")).toEqual([{ slug: "a", city: "x" }]);
  });
});

describe("compareHref", () => {
  it("round-trips through parseRefs", () => {
    const refs = [{ slug: "a", city: "x" }, { slug: "b" }];
    const href = compareHref(refs, { q: "fort" });
    const sp = new URLSearchParams(href.split("?")[1]);
    expect(parseRefs(sp.getAll("e"))).toEqual(refs);
    expect(sp.get("q")).toBe("fort");
    expect(compareHref([])).toBe("/compare");
  });
});

describe("haversineKm", () => {
  it("is ~0 for the same point and right for a known pair", () => {
    expect(haversineKm({ lat: 26.9, lng: 75.8 }, { lat: 26.9, lng: 75.8 })).toBe(0);
    // Delhi (28.6139, 77.2090) → Agra (27.1767, 78.0081): ~178 km great-circle
    const d = haversineKm({ lat: 28.6139, lng: 77.209 }, { lat: 27.1767, lng: 78.0081 });
    expect(d).toBeGreaterThan(170);
    expect(d).toBeLessThan(186);
  });
});

describe("sharedSources", () => {
  it("finds documents citing 2+ entities, matching URLs loosely", () => {
    const a = place("a", [ev("youtube", "https://youtu.be/X?t=10"), ev("wikipedia", "https://en.wikipedia.org/wiki/A")]);
    const b = place("b", [ev("youtube", "https://youtu.be/x/"), ev("blog", "https://blog/b")]);
    const shared = sharedSources([a, b, null]);
    expect(shared).toHaveLength(1);
    expect(shared[0]!.entities).toEqual([0, 1]);
  });
  it("does not count the same entity twice", () => {
    const a = place("a", [ev("blog", "https://x"), ev("blog", "https://x")]);
    expect(sharedSources([a])).toEqual([]);
  });
});

describe("decodeEntities / shortUrl", () => {
  it("decodes entities that leak into scraped titles", () => {
    expect(decodeEntities("A First Timer&#039;s Guide &amp; More &#x2013; &quot;x&quot;")).toBe('A First Timer\'s Guide & More – "x"');
  });
  it("distinguishes pages that share a site title", () => {
    expect(shortUrl("https://www.tourmyindia.com/states/assam/bihu-festival.html")).toBe("tourmyindia.com/…/bihu-festival.html");
    expect(shortUrl("https://en.wikivoyage.org/Jaipur")).toBe("en.wikivoyage.org/Jaipur");
    expect(shortUrl("https://example.com/")).toBe("example.com");
    expect(shortUrl("not a url")).toBeNull();
    expect(shortUrl(null)).toBeNull();
  });
});

describe("platformCounts", () => {
  it("counts sources per platform, most first", () => {
    const p = place("a", [ev("blog", "1"), ev("youtube", "2"), ev("youtube", "3")]);
    expect(platformCounts(p)).toEqual([["youtube", 2], ["blog", 1]]);
  });
});
