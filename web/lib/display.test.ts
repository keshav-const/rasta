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
