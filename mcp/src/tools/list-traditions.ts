import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { KhojClient, ListParams } from "../khoj-client.js";
import { compactRow, listNote } from "../shape.js";
import { handler } from "../tool-result.js";

const DESCRIPTION = `List cultural, non-place entities from Khoj — festivals, cuisines, crafts, performing arts, textiles, sports and the like — optionally scoped to a place. Returns compact source-backed rows; call \`get_place\` with a row's slug for the sources and quotes behind it.

\`type\` is required. Examples:
- folk festivals of India -> { type: "festival" }
- crafts of Kutch -> { type: "craft", city: "kutch" }
- best-corroborated regional cuisines -> { type: "cuisine", sort: "trust", min_sources: 2 }`;

const inputSchema = {
  type: z
    .string()
    .describe("Required cultural entity_type: festival | cuisine | craft | performing_art | textile | sport | ..."),
  city: z.string().optional().describe("Scope to a destination slug."),
  country: z.string().optional(),
  query: z.string().optional().describe("Free-text name search."),
  min_sources: z.number().int().min(1).optional(),
  sort: z.enum(["trust", "freshness"]).optional(),
  limit: z.number().int().min(1).max(25).optional().describe("Default 10, max 25."),
  cursor: z.string().optional(),
};

export function registerListTraditions(server: McpServer, client: KhojClient): void {
  server.registerTool(
    "list_traditions",
    { title: "List cultural traditions", description: DESCRIPTION, inputSchema },
    handler(async (args) => {
      const params: ListParams = {
        type: args.type,
        city: args.city,
        country: args.country,
        q: args.query,
        min_sources: args.min_sources,
        sort: args.sort,
        limit: args.limit ?? 10,
        cursor: args.cursor,
      };
      const { data, meta } = await client.entities(params);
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
