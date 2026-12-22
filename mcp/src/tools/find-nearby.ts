import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { KhojClient, ListParams } from "../khoj-client.js";
import { compactRow, listNote } from "../shape.js";
import { handler } from "../tool-result.js";

const DESCRIPTION = `Find places near a coordinate (lat/lng + radius) or inside a bounding box. Returns compact source-backed rows with \`distance_km\` when searching by radius, nearest first. Use for "what's around here", map pins, or itinerary clustering. For a named place use \`search_places\` instead.

Examples:
- within 5km of a point -> { lat: 26.9239, lng: 75.8267, radius_km: 5 }
- forts near a point -> { lat: 26.92, lng: 75.82, radius_km: 25, type: "poi", category: "fort" }
- inside a box -> { bbox: [75.70, 26.85, 75.90, 26.99] }`;

const inputSchema = {
  lat: z.number().min(-90).max(90).optional().describe("Latitude of the search centre."),
  lng: z.number().min(-180).max(180).optional().describe("Longitude of the search centre."),
  radius_km: z.number().min(0.1).max(50).optional().describe("Search radius in km (default 10, max 50)."),
  bbox: z
    .array(z.number())
    .length(4)
    .optional()
    .describe("Bounding box [minLng, minLat, maxLng, maxLat] — alternative to lat/lng/radius."),
  type: z.string().optional().describe("Filter by entity_type."),
  category: z.string().optional().describe("Filter by poi_category."),
  limit: z.number().int().min(1).max(25).optional().describe("Default 10, max 25."),
  cursor: z.string().optional(),
};

export function registerFindNearby(server: McpServer, client: KhojClient): void {
  server.registerTool(
    "find_nearby",
    { title: "Find places nearby (geo)", description: DESCRIPTION, inputSchema },
    handler(async (args) => {
      const hasPoint = args.lat !== undefined && args.lng !== undefined;
      const hasBbox = Array.isArray(args.bbox) && args.bbox.length === 4;
      if (!hasPoint && !hasBbox) {
        throw new Error("Provide either lat+lng (with optional radius_km) or a 4-number bbox.");
      }
      const params: ListParams = {
        type: args.type,
        category: args.category,
        limit: args.limit ?? 10,
        cursor: args.cursor,
      };
      if (hasBbox) {
        params.bbox = (args.bbox as number[]).join(",");
      } else {
        params.near = `${args.lat},${args.lng}`;
        params.radius_km = args.radius_km ?? 10;
      }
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
