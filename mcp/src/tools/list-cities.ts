import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { KhojClient, ListParams } from "../khoj-client.js";
import { compactCity } from "../shape.js";
import { handler } from "../tool-result.js";

const DESCRIPTION = `Browse Khoj's destinations — countries, states, regions and cities — each with how many entities it has. Use to discover which places are well-covered before searching, or to resolve a destination slug for \`search_places\`.

Examples:
- best-covered destinations -> { min_places: 20 }
- states only -> { type: "state" }
- find a city slug -> { query: "udaipur" }`;

const inputSchema = {
  country: z.string().optional().describe("Filter by country."),
  type: z.enum(["country", "state", "city", "region"]).optional().describe("Destination level."),
  query: z.string().optional().describe("Free-text name search over destinations."),
  min_places: z.number().int().min(1).optional().describe("Only destinations with >= this many entities."),
  limit: z.number().int().min(1).max(50).optional().describe("Default 20, max 50."),
  cursor: z.string().optional(),
};

export function registerListCities(server: McpServer, client: KhojClient): void {
  server.registerTool(
    "list_cities",
    { title: "List destinations", description: DESCRIPTION, inputSchema },
    handler(async (args) => {
      const params: ListParams = {
        country: args.country,
        type: args.type,
        q: args.query,
        min_places: args.min_places,
        limit: args.limit ?? 20,
        cursor: args.cursor,
      };
      const { data, meta } = await client.cities(params);
      const cities = (data ?? []).map(compactCity);
      return {
        cities,
        count: cities.length,
        ...(meta?.next_cursor ? { next_cursor: meta.next_cursor } : {}),
      };
    }),
  );
}
