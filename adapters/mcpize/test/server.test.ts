import { describe, expect, it } from "vitest";
import { createMcpizeServer } from "../src/server.js";

function makeMockFetch(): typeof fetch {
  return async (input) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.endsWith("/robots.txt")) {
      return new Response("User-agent: *\nAllow: /\n", {
        status: 200,
        headers: { "content-type": "text/plain" },
      });
    }
    if (url.endsWith("/llms.txt") || url.endsWith("/llms-full.txt") || url.endsWith("/sitemap.xml")) {
      return new Response("Not Found", { status: 404 });
    }
    return new Response(
      `<!doctype html><html lang="en"><head><title>MCPize Demo</title><meta name="description" content="Demo"></head><body><h1>MCPize Demo</h1><p>${"mcp ".repeat(60)}</p><h2>FAQ?</h2><p>${"info ".repeat(110)}</p><ul><li>1</li><li>2</li></ul></body></html>`,
      { status: 200, headers: { "content-type": "text/html" } }
    );
  };
}

describe("MCPize standalone Streamable HTTP server", () => {
  it("responds to /health and MCP tools/list + tools/call over real HTTP", async () => {
    const server = createMcpizeServer({ fetchImpl: makeMockFetch() });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));

    try {
      const addr = server.address();
      if (!addr || typeof addr === "string") throw new Error("Unexpected server address");
      const base = `http://127.0.0.1:${addr.port}`;

      const health = await fetch(`${base}/health`);
      expect(health.status).toBe(200);

      const listRes = await fetch(`${base}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      });
      expect(listRes.status).toBe(200);
      const listJson = (await listRes.json()) as { result: { tools: Array<{ name: string }> } };
      expect(listJson.result.tools.map((t) => t.name)).toEqual([
        "audit_ai_visibility",
        "generate_geo_fix_kit",
      ]);

      const callRes = await fetch(`${base}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: {
            name: "generate_geo_fix_kit",
            arguments: { url: "https://mcpize-site.example.com/" },
          },
        }),
      });
      expect(callRes.status).toBe(200);
      const callJson = (await callRes.json()) as { result: { content: Array<{ text: string }> } };
      const parsed = JSON.parse(callJson.result.content[0]!.text) as {
        fixKit: { llmsTxt: string; jsonLdSnippet: string };
      };
      expect(parsed.fixKit.llmsTxt).toContain("# MCPize Demo");
      expect(parsed.fixKit.jsonLdSnippet).toContain("application/ld+json");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
