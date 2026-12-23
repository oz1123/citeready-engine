# CiteReady MCP Server (MCPize)

Standalone Streamable HTTP MCP server for **CiteReady** — audit any website's AI Search Visibility (GEO/AEO) and generate ready-to-deploy `/llms.txt`, `/robots.txt` AI bot patches, and Schema.org JSON-LD snippets directly inside Claude, Cursor, Windsurf, or any MCP client.

## Tools
1. `audit_ai_visibility(url, include_fixes?)` — Full 0–100 score across 6 pillars + 8-bot `robots.txt` matrix + prioritized fixes + optional Auto-Fix Kit.
2. `generate_geo_fix_kit(url)` — Ready-to-deploy `llms.txt`, `robots.txt` patch, and validated JSON-LD snippet.

## Run Locally
```bash
npm run build:mcpize
PORT=8080 node adapters/mcpize/dist/server.js
```
