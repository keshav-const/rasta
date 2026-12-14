import { describe, it, expect } from "vitest";
import { normalize, slugify } from "./normalize";

describe("normalize", () => {
  it("lowercases, strips a leading 'the', and drops punctuation", () => {
    expect(normalize("The Haldiram's")).toBe("haldirams");
  });
  it("drops a trailing business-type suffix (but keeps a bare name)", () => {
    expect(normalize("Sharma Dhaba")).toBe("sharma");
    expect(normalize("Dhaba")).toBe("dhaba"); // single token: suffix NOT stripped
  });
  it("canonicalizes spelling variants", () => {
    expect(normalize("Chandni Chauk")).toBe("chandni chowk");
    expect(normalize("Paratha Waali Gali")).toBe("paratha wali gali");
  });
  it("collapses whitespace and returns '' for empty input", () => {
    expect(normalize("  Hawa   Mahal  ")).toBe("hawa mahal");
    expect(normalize("")).toBe("");
  });
});

describe("slugify", () => {
  it("produces a url-safe slug", () => {
    expect(slugify("Hawa Mahal")).toBe("hawa-mahal");
    expect(slugify("Haldiram's, Delhi")).toBe("haldirams-delhi");
  });
  it("collapses repeats and trims leading/trailing dashes", () => {
    expect(slugify("  --Dal__Lake--  ")).toBe("dal-lake");
  });
});
