import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { KhojClient, ListParams } from "../khoj-client.js";
import { compactRow, listNote } from "../shape.js";
import { handler } from "../tool-result.js";

const DESCRIPTION = `Search Khoj's India cultural graph for places and traditions by name, city, category or type, with trust/freshness filters. Returns compact, source-backed rows (name, slug, city, type, trust score, source count). Use this first to find candidates, then call \`get_place\` for one entity's full sources, quotes and timestamps.

Examples:
- cafes in Jaipur -> { query: "cafe", city: "jaipur" }
- most-corroborated temples in Tamil Nadu -> { category: "temple", city: "tamil-nadu", sort: "trust", min_sources: 2 }
- fresh restaurant recommendations -> { type: "poi", category: "restaurant", fresh_only: true }

Slugs (city/category/type) are lowercase-hyphenated. If a location is ambiguous the result \`note\` lists candidates.`;

const inputSchema = {
  query: z.string().optional().describe("Free-text name search (maps to q)."),
  city: z.string().optional().describe("Destination slug, e.g. \"jaipur\", \"tamil-nadu\"."),
  country: z.string().optional().describe("Country name, defaults to all (India-focused graph)."),
  category: z.string().optional().describe("poi_category, e.g. \"temple\", \"restaurant\", \"fort\"."),
  type: z
    .string()
    .optional()
    .describe("entity_type: poi | activity | festival | cuisine | craft | performing_art | ..."),
  min_sources: z.number().int().min(1).optional().describe("Only entities with >= this many sources."),
  min_platforms: z.number().int().min(1).optional(),
  fresh_only: z.boolean().optional().describe("Drop stale entities (enduring types are always kept)."),
  sort: z.enum(["trust", "freshness"]).optional().describe("Default: recommendation score."),
  limit: z.number().int().min(1).max(25).optional().describe("Default 10, max 25 (context budget)."),
  cursor: z.string().optional().describe("Opaque keyset cursor from a previous page's next_cursor."),
};

export function registerSearchPlaces(server: McpServer, client: KhojClient): void {
  server.registerTool(
    "search_places",
    { title: "Search places & traditions", description: DESCRIPTION, inputSchema },
    handler(async (args) => {
      const params: ListParams = {
        q: args.query,
        city: args.city,
        country: args.country,
        category: args.category,
        type: args.type,
        min_sources: args.min_sources,
        min_platforms: args.min_platforms,
        fresh_only: args.fresh_only,
        sort: args.sort,
        limit: args.limit ?? 10,
        cursor: args.cursor,
      };
      const { data, meta } = await client.places(params);
      const results = (data ?? []).map(compactRow);
      const note = listNote(meta);
      return {
        results,
        count: results.length,
        ...(meta?.next_cursor ? { next_cursor: meta.next_cursor } : {}),
        ...(note ? { note } : {}),
      };
    }),
  );
}
