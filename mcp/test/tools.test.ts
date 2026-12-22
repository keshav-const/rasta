import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { beforeEach, describe, expect, it } from "vitest";
import { KhojClient } from "../src/khoj-client";
import { buildServer } from "../src/server";
import { jsonResponse } from "./helpers";

/** Route a fake API by URL path so the whole server can be driven without a network. */
function routerFetch(): typeof fetch {
  return (async (input: string | URL | Request) => {
    const url = new URL(typeof input === "string" ? input : input.toString());
    const p = url.pathname;
    if (p === "/v1/stats") return jsonResponse(200, { data: { places: 10, cities: 2, sources: 3, claims: 4 } });
    if (p.startsWith("/v1/places/")) {
      const slug = decodeURIComponent(p.slice("/v1/places/".length));
      if (slug === "missing") return jsonResponse(404, { meta: {} });
      return jsonResponse(200, {
        data: {
          slug,
          name: "Hawa Mahal",
          entity_type: "poi",
          category: "attraction",
          city: "jaipur",
          country: "India",
          lat: 26.9,
          lng: 75.8,
          sources: 1,
          score: 0.5,
          trust: { sources: 1, platforms: 1, score: 0.18 },
          freshness: null,
          evidence: [
            {
              source: { platform: "youtube", title: "T", url: "https://youtu.be/x", creator: "C" },
              strength: 0.9,
              claims: [{ field: "tip", value: "go early", evidence: "go early", timestamp_seconds: 42 }],
            },
          ],
        },
        meta: { full_evidence: false },
      });
    }
    if (p === "/v1/places" || p === "/v1/entities") {
      return jsonResponse(200, {
        data: [
          {
            slug: "bapu-bazaar",
            name: "Bapu Bazaar",
            entity_type: p === "/v1/entities" ? "festival" : "poi",
            category: "market",
            city: "jaipur",
            country: "India",
            lat: 26.9,
            lng: 75.8,
            sources: 2,
            score: 0.6,
            trust: { sources: 2, platforms: 2, score: 0.5 },
            freshness: { label: "fresh" },
            distance_km: 1.23,
          },
        ],
        meta: { next_cursor: "CUR" },
      });
    }
    if (p === "/v1/cities") {
      return jsonResponse(200, {
        data: [{ slug: "delhi", name: "Delhi", type: "city", country: "India", lat: 0, lng: 0, places: 373 }],
        meta: {},
      });
    }
    return jsonResponse(404, { meta: {} });
  }) as unknown as typeof fetch;
}

async function connect() {
  const khoj = new KhojClient({ fetchImpl: routerFetch(), apiKey: "k" });
  const { server } = buildServer({ client: khoj });
  const [clientT, serverT] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "0.0.0" });
  await Promise.all([server.connect(serverT), client.connect(clientT)]);
  return client;
}

function parse(r: Awaited<ReturnType<Client["callTool"]>>) {
  const content = r.content as Array<{ type: string; text: string }>;
  return JSON.parse(content[0]!.text);
}

describe("MCP tools (in-memory server)", () => {
  let client: Client;
  beforeEach(async () => {
    client = await connect();
  });

  it("registers all six tools", async () => {
    const names = (await client.listTools()).tools.map((t) => t.name).sort();
    expect(names).toEqual(
      ["find_nearby", "get_place", "get_stats", "list_cities", "list_traditions", "search_places"].sort(),
    );
  });

  it("get_stats renames places->entities", async () => {
    const out = parse(await client.callTool({ name: "get_stats", arguments: {} }));
    expect(out).toMatchObject({ entities: 10, cities: 2, as_of: "live" });
  });

  it("search_places returns compact rows + next_cursor", async () => {
    const out = parse(await client.callTool({ name: "search_places", arguments: { city: "jaipur" } }));
    expect(out.results[0]).toMatchObject({ slug: "bapu-bazaar", type: "poi" });
    expect(out.next_cursor).toBe("CUR");
  });

  it("get_place exposes provenance and the teaser flag", async () => {
    const out = parse(await client.callTool({ name: "get_place", arguments: { slug: "hawa-mahal", city: "jaipur" } }));
    expect(out.sources[0].claims[0]).toMatchObject({ quote: "go early", timestamp_seconds: 42 });
    expect(out.teaser).toBe(true);
  });

  it("get_place on a missing slug returns an error result", async () => {
    const r = await client.callTool({ name: "get_place", arguments: { slug: "missing" } });
    expect(r.isError).toBe(true);
  });

  it("find_nearby requires a point or bbox", async () => {
    const r = await client.callTool({ name: "find_nearby", arguments: { limit: 3 } });
    expect(r.isError).toBe(true);
  });

  it("find_nearby returns distance_km rows for a point", async () => {
    const out = parse(await client.callTool({ name: "find_nearby", arguments: { lat: 26.9, lng: 75.8 } }));
    expect(out.results[0].distance_km).toBe(1.2);
  });

  it("list_cities returns destinations", async () => {
    const out = parse(await client.callTool({ name: "list_cities", arguments: { min_places: 50 } }));
    expect(out.cities[0]).toMatchObject({ slug: "delhi", places: 373 });
  });

  it("list_traditions requires type and returns rows", async () => {
    const out = parse(await client.callTool({ name: "list_traditions", arguments: { type: "festival" } }));
    expect(out.results[0].type).toBe("festival");
  });
});
