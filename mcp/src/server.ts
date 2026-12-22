/**
 * Builds the Khoj McpServer and registers all tools, resources and prompts.
 * Transport-agnostic: `index.ts` wires stdio. (A future `http.ts` could wire Streamable HTTP
 * against this same builder — DESIGN.md D4.)
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { KhojClient, type KhojClientOptions } from "./khoj-client.js";
import { registerFindNearby } from "./tools/find-nearby.js";
import { registerGetPlace } from "./tools/get-place.js";
import { registerGetStats } from "./tools/get-stats.js";
import { registerListCities } from "./tools/list-cities.js";
import { registerListTraditions } from "./tools/list-traditions.js";
import { registerSearchPlaces } from "./tools/search-places.js";
import { registerPlaceResource } from "./resources/place.js";
import { registerStatsResource } from "./resources/stats.js";
import { registerCulturalTripPrompt } from "./prompts/cultural-trip.js";
import { registerVerifyClaimPrompt } from "./prompts/verify-claim.js";

export const SERVER_NAME = "khoj";
export const SERVER_VERSION = "0.1.0";

export interface BuildOptions {
  client?: KhojClient;
  clientOptions?: KhojClientOptions;
}

/** Create a fully-wired server plus its client (so callers can warm up / reuse it). */
export function buildServer(opts: BuildOptions = {}): { server: McpServer; client: KhojClient } {
  const client = opts.client ?? new KhojClient(opts.clientOptions);

  const server = new McpServer({
    name: SERVER_NAME,
    version: SERVER_VERSION,
  });

  // Tools
  registerGetStats(server, client);
  registerSearchPlaces(server, client);
  registerGetPlace(server, client);
  registerFindNearby(server, client);
  registerListCities(server, client);
  registerListTraditions(server, client);

  // Resources
  registerStatsResource(server, client);
  registerPlaceResource(server, client);

  // Prompts
  registerCulturalTripPrompt(server);
  registerVerifyClaimPrompt(server);

  return { server, client };
}
