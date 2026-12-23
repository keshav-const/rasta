import { describe, it, expect } from "vitest";
import { pretty, typeLabel, placeTypeLabel, platformMeta } from "./display";

describe("pretty", () => {
  it("replaces underscores and title-cases each word", () => {
    expect(pretty("performing_art")).toBe("Performing Art");
    expect(pretty("street_food")).toBe("Street Food");
  });
  it("is safe on null/undefined/empty", () => {
    expect(pretty(null)).toBe("");
    expect(pretty(undefined)).toBe("");
    expect(pretty("")).toBe("");
  });
});

describe("typeLabel", () => {
  it("uses the category for a generic POI", () => {
    expect(typeLabel("poi", "lake")).toBe("Lake");
  });
  it("falls back to 'Place' for a POI with no category", () => {
    expect(typeLabel("poi", null)).toBe("Place");
  });
  it("maps known entity types to friendly labels", () => {
    expect(typeLabel("festival", null)).toBe("Festival");
    expect(typeLabel("performing_art", null)).toBe("Performing art");
  });
  it("prettifies an unknown entity type", () => {
    expect(typeLabel("sacred_site", null)).toBe("Sacred Site");
  });
  it("placeTypeLabel reads straight off a Place-like object", () => {
    expect(placeTypeLabel({ entity_type: "poi", category: "fort" })).toBe("Fort");
  });
});

describe("platformMeta", () => {
  it("returns known platform metadata", () => {
    expect(platformMeta("youtube").label).toBe("YouTube");
    expect(platformMeta("wikipedia").glyph).toBe("W");
  });
  it("falls back to a prettified label + bullet glyph for unknown platforms", () => {
    expect(platformMeta("some_blog")).toEqual({ label: "Some Blog", glyph: "•" });
  });
});

import { atLeast, describeFreshness, humanAge } from "./display";

describe("describeFreshness (band-aware wording)", () => {
  it("explains why a 711-day-old monument source is still current", () => {
    const d = describeFreshness({ latest_source: "2025-01-10", age_days: 711, score: 1, label: "fresh" }, "attraction");
    expect(d.label).toBe("Current");
    expect(d.detail).toContain("1.9 years");
    expect(d.detail).toContain("2 years");
  });
  it("uses the 6-month window for volatile categories", () => {
    const d = describeFreshness({ latest_source: "x", age_days: 400, score: 0.4, label: "aging" }, "restaurant");
    expect(d.label).toBe("Aging");
    expect(d.detail).toContain("6 months");
  });
  it("handles enduring and undated", () => {
    expect(describeFreshness(null, null).label).toBe("Enduring");
    expect(describeFreshness({ latest_source: null, age_days: null, score: 0, label: "unknown" }, "temple").label).toBe("Undated");
  });
  it("humanAge", () => {
    expect(humanAge(1)).toBe("1 day");
    expect(humanAge(120)).toBe("4 months");
    expect(humanAge(1100)).toBe("3 years");
  });
});

describe("atLeast", () => {
  it("rounds live counts down so copy never overstates", () => {
    expect(atLeast(15517)).toBe("15,500+");
    expect(atLeast(2200)).toBe("2,200+");
    expect(atLeast(847)).toBe("840+");
    expect(atLeast(7)).toBe("7+");
  });
});
