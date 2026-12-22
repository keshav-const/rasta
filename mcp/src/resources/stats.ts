import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { KhojClient } from "../khoj-client.js";
import { toText } from "../shape.js";

/** `khoj://stats` — the current graph headline as pinnable context. */
export function registerStatsResource(server: McpServer, client: KhojClient): void {
  server.registerResource(
    "khoj-stats",
    "khoj://stats",
    {
      title: "Khoj graph stats",
      description: "Live headline size of the Khoj cultural-data graph (entities, cities, sources, claims).",
      mimeType: "application/json",
    },
    async (uri) => {
      const { data } = await client.stats();
      const payload = {
        entities: data.places,
        cities: data.cities,
        sources: data.sources,
        claims: data.claims,
        as_of: "live",
      };
      return {
        contents: [{ uri: uri.href, mimeType: "application/json", text: toText(payload) }],
      };
    },
  );
}
