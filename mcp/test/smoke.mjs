// Live end-to-end smoke: spawn the built stdio server and call every tool via the MCP client.
// Run: KHOJ_API_KEY=... node test/smoke.mjs
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const transport = new StdioClientTransport({
  command: "node",
  args: ["dist/index.js"],
  env: { ...process.env },
});
const client = new Client({ name: "smoke", version: "0.0.0" });
await client.connect(transport);

const tools = await client.listTools();
console.log("TOOLS:", tools.tools.map((t) => t.name).join(", "));
const prompts = await client.listPrompts();
console.log("PROMPTS:", prompts.prompts.map((p) => p.name).join(", "));
const resources = await client.listResources();
const templates = await client.listResourceTemplates();
console.log(
  "RESOURCES:",
  [...resources.resources.map((r) => r.uri), ...templates.resourceTemplates.map((t) => t.uriTemplate)].join(", "),
);

async function call(name, args) {
  const r = await client.callTool({ name, arguments: args });
  const text = r.content?.[0]?.text ?? "";
  const first = text.slice(0, 220).replace(/\s+/g, " ");
  console.log(`\n# ${name}(${JSON.stringify(args)}) isError=${r.isError ? "YES" : "no"}`);
  console.log("  ->", first);
  return { r, text };
}

await call("get_stats", {});
const { text: searchText } = await call("search_places", { city: "jaipur", sort: "trust", limit: 3 });
// Pull a slug+city from the search result to exercise get_place.
let slug, city;
try {
  const parsed = JSON.parse(searchText);
  slug = parsed.results?.[0]?.slug;
  city = parsed.results?.[0]?.city;
} catch {}
if (slug) await call("get_place", { slug, city });
await call("find_nearby", { lat: 26.9239, lng: 75.8267, radius_km: 8, limit: 3 });
await call("list_cities", { min_places: 50, limit: 3 });
await call("list_traditions", { type: "festival", limit: 3 });
// Error path: a slug that doesn't exist.
await call("get_place", { slug: "definitely-not-a-real-place-xyz" });

await client.close();
console.log("\nSMOKE OK");
