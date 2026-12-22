#!/usr/bin/env node
/**
 * stdio entrypoint for the Khoj MCP server (DESIGN.md D4).
 *
 * The MCP protocol owns stdout, so ALL diagnostics go to stderr (DESIGN.md §6.5) and never
 * include the API key or any user PII.
 */
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { buildServer, SERVER_NAME, SERVER_VERSION } from "./server.js";

function logStderr(msg: string): void {
  process.stderr.write(`[${SERVER_NAME}] ${msg}\n`);
}

async function main(): Promise<void> {
  const { server, client } = buildServer();

  // Best-effort warm-up for the Render free-tier cold start — never blocks or throws.
  void client.warmUp();

  const transport = new StdioServerTransport();
  await server.connect(transport);

  logStderr(
    `v${SERVER_VERSION} ready on stdio — base=${process.env.KHOJ_API_BASE ?? "default"}, key=${
      client.hasApiKey ? "set" : "absent (free teaser tier)"
    }`,
  );

  const shutdown = async (): Promise<void> => {
    try {
      await server.close();
    } finally {
      process.exit(0);
    }
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
}

main().catch((e) => {
  logStderr(`fatal: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
