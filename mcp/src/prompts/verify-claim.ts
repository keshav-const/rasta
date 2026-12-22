import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

/** `verify_claim` — steers the model toward provenance for one entity. */
export function registerVerifyClaimPrompt(server: McpServer): void {
  server.registerPrompt(
    "verify_claim",
    {
      title: "Verify with Khoj's sources",
      description: "Report what Khoj's sourced data says about an entity, and exactly who the sources are.",
      argsSchema: {
        entity: z.string().describe("Place or tradition name/slug to verify, e.g. \"hawa-mahal\"."),
        city: z.string().optional().describe("Destination slug to disambiguate, if needed."),
      },
    },
    ({ entity, city }) => {
      const where = city?.trim() ? ` (city: ${city})` : "";
      return {
        messages: [
          {
            role: "user",
            content: {
              type: "text",
              text: `Using the Khoj tools, report what the sourced data says about "${entity}"${where}.

Steps:
1. If you don't have the slug, call \`search_places\` to find it.
2. Call \`get_place\` for the entity and summarise ONLY what the sources support.
3. For every statement, attribute it: source platform, creator/title, and the supporting quote (plus timestamp for video).
4. State the trust level (score, number of sources and platforms). If \`teaser\` is true, note that more evidence exists behind a pro key.
5. If Khoj has no data on it, say so plainly — do not fill the gap with outside knowledge unless asked.`,
            },
          },
        ],
      };
    },
  );
}
