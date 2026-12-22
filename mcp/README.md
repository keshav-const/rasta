# @khoj/mcp — Khoj MCP server

An [MCP](https://modelcontextprotocol.io) server that exposes **Khoj** — a provenance-first
cultural-data API for India — to AI agents (Claude Desktop, Claude Code, and any MCP host).

Every answer is **source-backed**: trust scores, source counts and platforms on each entity, and —
for one entity — the actual sources, claims, supporting quotes and (for video) timestamps. An agent
can *cite* Khoj, not just repeat it.

> Design & rationale: [`DESIGN.md`](./DESIGN.md).

## Tools

| Tool | What it does |
|---|---|
| `search_places` | Find places/traditions by name, city, category, type, trust/freshness filters. |
| `get_place` | Full detail for one entity **with its sources, claims, quotes and timestamps**. |
| `find_nearby` | Geo search around a lat/lng (or bounding box). |
| `list_cities` | Browse destinations (countries/states/cities/regions) by entity count. |
| `list_traditions` | Festivals, cuisines, crafts, performing arts, textiles, sports… |
| `get_stats` | Headline graph size (entities, cities, sources, claims). |

Plus **resources** (`khoj://stats`, `khoj://place/{city}/{slug}`) to pin Khoj data into context,
and **prompts** (`cultural_trip`, `verify_claim`) that steer the model toward sourced answers.

## Install / run with Claude Desktop

Add to `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "khoj": {
      "command": "npx",
      "args": ["-y", "@khoj/mcp"],
      "env": {
        "KHOJ_API_KEY": "khoj_xxx",
        "KHOJ_API_BASE": "https://khoj-ibli.onrender.com"
      }
    }
  }
}
```

- `KHOJ_API_KEY` is **optional** — without it the server works at the free "teaser" tier (every
  source plus the top source's claims). A pro+ key unlocks full per-claim evidence. Get one at the
  Khoj developer portal.
- `KHOJ_API_BASE` is optional (defaults to the production API).

The API key is read from the environment only and is **never logged**.

## Develop

```bash
npm install
npm run build        # tsc -> dist/
npm test             # vitest (unit + in-memory server)
npm run typecheck
npm run inspect      # build + open the MCP Inspector against this server
```

### Live smoke test

```bash
npm run build
KHOJ_API_KEY=khoj_xxx node test/smoke.mjs   # calls every tool against the real API
```

## Notes

- **Cold start:** the reference API runs on a free tier that spins down; the first call after idle
  can take ~15s. The server fires a non-blocking warm-up on startup.
- **Read-only:** no mutation tools; the graph is read-only here.
- **Transport:** stdio (this build). A hosted Streamable-HTTP transport is a planned addition
  (see DESIGN.md §D4, phase 3).
