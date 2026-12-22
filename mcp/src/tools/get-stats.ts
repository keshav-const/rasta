import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { KhojClient } from "../khoj-client.js";
import { handler } from "../tool-result.js";

const DESCRIPTION = `Headline size of the Khoj cultural-data graph for India: total entities (places + traditions), cities/destinations, sources, and sourced claims. Use this to report coverage or sanity-check how much data backs an answer. Live numbers, no arguments.`;

export function registerGetStats(server: McpServer, client: KhojClient): void {
  server.registerTool(
    "get_stats",
    {
      title: "Khoj graph stats",
      description: DESCRIPTION,
      inputSchema: {},
    },
    handler(async () => {
      const { data } = await client.stats();
      return {
        entities: data.places,
        cities: data.cities,
        sources: data.sources,
        claims: data.claims,
        as_of: "live",
      };
    }),
  );
}
