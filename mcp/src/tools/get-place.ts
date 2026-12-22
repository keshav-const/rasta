import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { KhojClient } from "../khoj-client.js";
import { shapeDetail } from "../shape.js";
import { handler } from "../tool-result.js";

const DESCRIPTION = `Full detail for ONE entity, WITH its provenance: every source (platform, title, URL, creator, date), the specific claims each source makes, the supporting quote, and — for video — the timestamp. This is what lets you CITE Khoj: "according to <creator> at 12:04, ...". Use after \`search_places\`/\`find_nearby\` give you a slug.

Pass \`city\` to disambiguate when two places share a slug (the error lists candidates if you omit it). If \`teaser\` is true in the result, the caller's plan only returned the top source's claims — a pro API key reveals the rest.`;

const inputSchema = {
  slug: z.string().describe("Entity slug from a search result, e.g. \"hawa-mahal\"."),
  city: z
    .string()
    .optional()
    .describe("Destination slug to disambiguate a shared slug, e.g. \"jaipur\"."),
};

export function registerGetPlace(server: McpServer, client: KhojClient): void {
  server.registerTool(
    "get_place",
    { title: "Get place detail with sources", description: DESCRIPTION, inputSchema },
    handler(async (args) => {
      const { data, meta } = await client.place(args.slug, args.city);
      return shapeDetail(data, meta) as unknown as Record<string, unknown>;
    }),
  );
}
