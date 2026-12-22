import { McpServer, ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import { KhojApiError } from "../errors.js";
import type { KhojClient } from "../khoj-client.js";
import { shapeDetail, toText } from "../shape.js";

/**
 * `khoj://place/{city}/{slug}` — a place's full detail + provenance as an attachable document,
 * so a host can pin Khoj data into context deterministically (not only via a tool call).
 */
export function registerPlaceResource(server: McpServer, client: KhojClient): void {
  server.registerResource(
    "khoj-place",
    new ResourceTemplate("khoj://place/{city}/{slug}", { list: undefined }),
    {
      title: "Khoj place detail",
      description:
        "Full detail and provenance (sources, claims, quotes, timestamps) for one Khoj entity, addressed by city and slug.",
      mimeType: "application/json",
    },
    async (uri, variables) => {
      const city = decodeURIComponent(String(variables.city ?? ""));
      const slug = decodeURIComponent(String(variables.slug ?? ""));
      try {
        const { data, meta } = await client.place(slug, city || undefined);
        const payload = shapeDetail(data, meta);
        return { contents: [{ uri: uri.href, mimeType: "application/json", text: toText(payload) }] };
      } catch (e) {
        const msg = e instanceof KhojApiError ? e.message : `Could not load ${slug}.`;
        return { contents: [{ uri: uri.href, mimeType: "text/plain", text: msg }] };
      }
    },
  );
}
