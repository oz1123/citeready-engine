# CiteReady — AI Search (GEO/AEO) Audit & Auto-Fix Engine

Deterministic, high-margin **AI Search Visibility (GEO/AEO)** auditor and **Auto-Fix Kit** generator built once on TypeScript (`@citeready/core`) and packaged for 4 distribution channels:

1. **Cloudflare Workers Edge API & Live Demo** (`apps/worker/`) — REST API (`/api/v1/audit`, `/api/v1/batch`), OpenAPI 3.1 (`/openapi.json`), authenticated Remote MCP (`/mcp`), and live rate-limited web tester (`/`).
2. **Apify Store PPE Actor** (`adapters/apify/`) — Pay-Per-Event (`$0.01/url-audited`, `$0.02/domain fix-kit-generated`), zero Chromium overhead, built-in sitemap expansion.
3. **MCPize Standalone MCP Server** (`adapters/mcpize/`) — Streamable HTTP MCP server for Claude, Cursor, Windsurf, and AI agents.
4. **RapidAPI Ready** — Import `/openapi.json` directly into RapidAPI Provider Studio.

## Architecture
- `packages/core` — Edge-safe Web Standard TypeScript engine: SSRF guard, bounded streaming fetcher, RFC 9309 `robots.txt` AI bot parser, `llms.txt` validator, JSON-LD + SSR HTML analyzer, 6-pillar 0–100 scorer, and Auto-Fix Kit generator.
- `apps/worker` — Cloudflare Worker serving REST, MCP, OpenAPI, weekly cron smoke test, and public demo UI with server-side Fix Kit redaction.
- `adapters/apify` — Self-contained Apify Actor with per-domain Fix Kit billing and failed-URL non-billing.
- `adapters/mcpize` — Standalone Node 22 Streamable HTTP MCP server.

## Local Verification
```bash
npm install
npm run typecheck
npm test
```

See [PUBLISHING.md](./PUBLISHING.md) for the 10-minute marketplace publishing checklist (Apify, MCPize, RapidAPI).
