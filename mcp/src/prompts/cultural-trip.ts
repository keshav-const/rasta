import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

/** `cultural_trip` — steers the model to build a sourced, cite-able itinerary. */
export function registerCulturalTripPrompt(server: McpServer): void {
  server.registerPrompt(
    "cultural_trip",
    {
      title: "Plan a culturally-rich trip",
      description:
        "Draft a culturally-rich itinerary for a destination using Khoj's sourced data, with citations.",
      argsSchema: {
        city: z.string().describe("Destination slug or name, e.g. \"jaipur\"."),
        days: z.string().optional().describe("Trip length in days (default 3)."),
      },
    },
    ({ city, days }) => {
      const n = days?.trim() || "3";
      return {
        messages: [
          {
            role: "user",
            content: {
              type: "text",
              text: `Plan a ${n}-day culturally-rich trip to ${city} using the Khoj tools.

Steps:
1. Call \`search_places\` for ${city} to find top places (sort by trust), and \`list_traditions\` for its festivals, cuisines and crafts.
2. For each place or tradition you recommend, call \`get_place\` and CITE the source — name the creator/platform and, for video, the timestamp (e.g. "per <creator> at 12:04").
3. Prefer well-corroborated entities (higher trust score, more sources). Flag anything thin.
4. Produce a day-by-day plan grouped sensibly (use \`find_nearby\` to cluster stops that are close together).

Be honest about coverage: if Khoj has little on ${city}, say so rather than inventing.`,
            },
          },
        ],
      };
    },
  );
}
