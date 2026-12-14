import { describe, it, expect, vi, afterEach } from "vitest";
import { searchPlacesResult } from "./khoj";

// searchPlacesResult must tell an API outage apart from a genuinely empty result set
// (audit 3.1/4.1). We mock fetch to exercise all three branches.
afterEach(() => vi.unstubAllGlobals());

function mockFetch(impl: () => Promise<Response>) {
  vi.stubGlobal("fetch", vi.fn(impl));
}

describe("searchPlacesResult", () => {
  it("returns ok+data on a 200 with a data envelope", async () => {
    const places = [{ slug: "nainital", name: "Nainital" }];
    mockFetch(async () => new Response(JSON.stringify({ data: places }), { status: 200 }));
    const res = await searchPlacesResult("nainital");
    expect(res).toEqual({ ok: true, data: places });
  });

  it("returns ok+[] for a successful but empty result (not an error)", async () => {
    mockFetch(async () => new Response(JSON.stringify({ data: [] }), { status: 200 }));
    const res = await searchPlacesResult("zzzznomatch");
    expect(res).toEqual({ ok: true, data: [] });
  });

  it("returns an 'unreachable' error on a non-2xx response", async () => {
    mockFetch(async () => new Response("upstream down", { status: 502 }));
    const res = await searchPlacesResult("nainital");
    expect(res).toEqual({ ok: false, error: "unreachable" });
  });

  it("returns an 'unreachable' error when fetch throws (network failure)", async () => {
    mockFetch(async () => {
      throw new Error("ECONNREFUSED");
    });
    const res = await searchPlacesResult("nainital");
    expect(res).toEqual({ ok: false, error: "unreachable" });
  });
});
