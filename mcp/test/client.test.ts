import { describe, expect, it } from "vitest";
import { KhojApiError } from "../src/errors";
import { KhojClient } from "../src/khoj-client";
import { hangingFetch, jsonResponse, stubFetch } from "./helpers";

describe("KhojClient", () => {
  it("unwraps the {data, meta} envelope", async () => {
    const { impl } = stubFetch(jsonResponse(200, { data: { places: 1, cities: 2, sources: 3, claims: 4 } }));
    const client = new KhojClient({ fetchImpl: impl, apiKey: "k" });
    const { data } = await client.stats();
    expect(data).toEqual({ places: 1, cities: 2, sources: 3, claims: 4 });
  });

  it("sends the X-API-Key header when a key is set, and omits it otherwise", async () => {
    const withKey = stubFetch(jsonResponse(200, { data: [] }));
    await new KhojClient({ fetchImpl: withKey.impl, apiKey: "secret" }).places({ limit: 1 });
    expect(withKey.calls[0]!.headers["x-api-key"]).toBe("secret");

    const noKey = stubFetch(jsonResponse(200, { data: [] }));
    await new KhojClient({ fetchImpl: noKey.impl }).places({ limit: 1 });
    expect(noKey.calls[0]!.headers["x-api-key"]).toBeUndefined();
  });

  it("serialises params and skips empty ones", async () => {
    const { impl, calls } = stubFetch(jsonResponse(200, { data: [] }));
    await new KhojClient({ fetchImpl: impl }).places({ q: "cafe", city: "jaipur", limit: 5, country: "" });
    const url = new URL(calls[0]!.url);
    expect(url.searchParams.get("q")).toBe("cafe");
    expect(url.searchParams.get("city")).toBe("jaipur");
    expect(url.searchParams.get("limit")).toBe("5");
    expect(url.searchParams.has("country")).toBe(false);
  });

  it("maps a timeout/abort to an 'unreachable' error", async () => {
    const client = new KhojClient({ fetchImpl: hangingFetch, timeoutMs: 5 });
    await expect(client.stats()).rejects.toMatchObject({ kind: "unreachable" });
  });

  it("maps HTTP statuses to typed errors", async () => {
    const mk = (status: number, body: unknown, headers?: Record<string, string>) =>
      new KhojClient({ fetchImpl: stubFetch(jsonResponse(status, body, headers)).impl }).stats();

    await expect(mk(400, { error: "bad city" })).rejects.toMatchObject({ kind: "invalid_parameter" });
    await expect(mk(401, {})).rejects.toMatchObject({ kind: "unauthorized" });
    await expect(mk(404, {})).rejects.toMatchObject({ kind: "not_found" });
    await expect(mk(429, {}, { "retry-after": "30" })).rejects.toMatchObject({
      kind: "rate_limited",
      retryAfter: 30,
    });
    await expect(mk(503, {})).rejects.toMatchObject({ kind: "unreachable" });
  });

  it("surfaces ambiguous 404 candidates from meta", async () => {
    const body = { meta: { candidates: [{ city: "jaipur", slug: "x", name: "X" }] } };
    const client = new KhojClient({ fetchImpl: stubFetch(jsonResponse(404, body)).impl });
    await client.place("x").catch((e: unknown) => {
      expect(e).toBeInstanceOf(KhojApiError);
      expect((e as KhojApiError).candidates).toHaveLength(1);
    });
    expect.assertions(2);
  });
});
