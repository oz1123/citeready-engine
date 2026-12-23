import { describe, expect, it } from "vitest";
import { createWorkerHandler, type WorkerEnv } from "../src/index.js";

const TEST_ENV: WorkerEnv = {
  INTERNAL_API_KEY: "test-internal-secret-key-2026",
  RAPIDAPI_PROXY_SECRET: "test-rapidapi-proxy-secret-2026",
};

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
      `<!doctype html><html lang="en"><head><title>Worker Test Site</title><meta name="description" content="Testing CiteReady Worker endpoint."></head><body><h1>Worker Test Site</h1><p>${"clarity ".repeat(50)}</p><h2>How does it work?</h2><p>${"details ".repeat(120)}</p><ul><li>Fast</li><li>Edge</li></ul></body></html>`,
      { status: 200, headers: { "content-type": "text/html; charset=utf-8" } }
    );
  };
}

describe("CiteReady Cloudflare Worker", () => {
  it("serves GET /health, GET /openapi.json, and GET / HTML demo", async () => {
    const handler = createWorkerHandler({ fetchImpl: makeMockFetch() });

    const health = await handler.fetch(new Request("https://citeready.oz1123.workers.dev/health"), TEST_ENV);
    expect(health.status).toBe(200);
    const healthJson = (await health.json()) as { status: string; service: string };
    expect(healthJson.status).toBe("ok");
    expect(healthJson.service).toBe("citeready");

    const openapi = await handler.fetch(new Request("https://citeready.oz1123.workers.dev/openapi.json"), TEST_ENV);
    expect(openapi.status).toBe(200);
    const spec = (await openapi.json()) as { openapi: string; paths: Record<string, unknown> };
    expect(spec.openapi).toBe("3.1.0");
    expect(spec.paths["/api/v1/audit"]).toBeDefined();
    expect(spec.paths["/api/v1/batch"]).toBeDefined();

    const home = await handler.fetch(new Request("https://citeready.oz1123.workers.dev/"), TEST_ENV);
    expect(home.status).toBe(200);
    expect(home.headers.get("content-type")).toContain("text/html");
    const html = await home.text();
    expect(html).toContain("CiteReady");
  });

  it("enforces auth on /api/v1/audit, /api/v1/batch, and /mcp (Review Focus #4)", async () => {
    const handler = createWorkerHandler({ fetchImpl: makeMockFetch() });

    const noAuthAudit = await handler.fetch(
      new Request("https://citeready.oz1123.workers.dev/api/v1/audit", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url: "https://site.example.com/" }),
      }),
      TEST_ENV
    );
    expect(noAuthAudit.status).toBe(401);

    const badAuthAudit = await handler.fetch(
      new Request("https://citeready.oz1123.workers.dev/api/v1/audit", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: "Bearer wrong-key",
        },
        body: JSON.stringify({ url: "https://site.example.com/" }),
      }),
      TEST_ENV
    );
    expect(badAuthAudit.status).toBe(401);

    // Valid Bearer returns full Fix Kit
    const validBearer = await handler.fetch(
      new Request("https://citeready.oz1123.workers.dev/api/v1/audit", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${TEST_ENV.INTERNAL_API_KEY}`,
        },
        body: JSON.stringify({ url: "https://site.example.com/" }),
      }),
      TEST_ENV
    );
    expect(validBearer.status).toBe(200);
    const fullData = (await validBearer.json()) as { status: string; fixKit?: { llmsTxt?: string } };
    expect(fullData.status).toBe("ok");
    expect(fullData.fixKit?.llmsTxt).toContain("# Worker Test Site");

    // Valid RapidAPI Proxy Secret works too
    const validRapid = await handler.fetch(
      new Request("https://citeready.oz1123.workers.dev/api/v1/audit", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-rapidapi-proxy-secret": TEST_ENV.RAPIDAPI_PROXY_SECRET!,
        },
        body: JSON.stringify({ url: "https://site.example.com/" }),
      }),
      TEST_ENV
    );
    expect(validRapid.status).toBe(200);
  });

  it("caps /api/v1/batch at max 5 URLs", async () => {
    const handler = createWorkerHandler({ fetchImpl: makeMockFetch() });
    const sixUrls = Array.from({ length: 6 }, (_, i) => `https://site${i}.example.com/`);
    const res = await handler.fetch(
      new Request("https://citeready.oz1123.workers.dev/api/v1/batch", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${TEST_ENV.INTERNAL_API_KEY}`,
        },
        body: JSON.stringify({ urls: sixUrls }),
      }),
      TEST_ENV
    );
    expect(res.status).toBe(400);
  });

  it("redacts Fix Kit server-side on /api/demo/audit and rate-limits after 5 requests/hour per IP (Review Focus #4)", async () => {
    const handler = createWorkerHandler({ fetchImpl: makeMockFetch() });

    for (let i = 0; i < 5; i++) {
      const res = await handler.fetch(
        new Request("https://citeready.oz1123.workers.dev/api/demo/audit", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "cf-connecting-ip": "203.0.113.42",
          },
          body: JSON.stringify({ url: "https://site.example.com/" }),
        }),
        TEST_ENV
      );
      expect(res.status).toBe(200);
      const data = (await res.json()) as {
        status: string;
        score: number;
        fixKit: { redacted: boolean; llmsTxt?: string };
      };
      expect(data.status).toBe("ok");
      expect(data.fixKit.redacted).toBe(true);
      expect(data.fixKit.llmsTxt).toBeUndefined();
    }

    // 6th call from same IP within the hour -> 429
    const blocked = await handler.fetch(
      new Request("https://citeready.oz1123.workers.dev/api/demo/audit", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "cf-connecting-ip": "203.0.113.42",
        },
        body: JSON.stringify({ url: "https://site.example.com/" }),
      }),
      TEST_ENV
    );
    expect(blocked.status).toBe(429);
  });

  it("serves authenticated MCP JSON-RPC initialize, tools/list, and tools/call on /mcp", async () => {
    const handler = createWorkerHandler({ fetchImpl: makeMockFetch() });

    // Unauthenticated rejected
    const unauth = await handler.fetch(
      new Request("https://citeready.oz1123.workers.dev/mcp", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      }),
      TEST_ENV
    );
    expect(unauth.status).toBe(401);

    // tools/list authenticated
    const listRes = await handler.fetch(
      new Request("https://citeready.oz1123.workers.dev/mcp", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${TEST_ENV.INTERNAL_API_KEY}`,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
      }),
      TEST_ENV
    );
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as { result: { tools: Array<{ name: string }> } };
    expect(listJson.result.tools.map((t) => t.name)).toEqual([
      "audit_ai_visibility",
      "generate_geo_fix_kit",
    ]);

    // tools/call authenticated
    const callRes = await handler.fetch(
      new Request("https://citeready.oz1123.workers.dev/mcp", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${TEST_ENV.INTERNAL_API_KEY}`,
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 3,
          method: "tools/call",
          params: {
            name: "audit_ai_visibility",
            arguments: { url: "https://site.example.com/", include_fixes: true },
          },
        }),
      }),
      TEST_ENV
    );
    expect(callRes.status).toBe(200);
    const callJson = (await callRes.json()) as {
      result: { content: Array<{ type: string; text: string }>; isError?: boolean };
    };
    expect(callJson.result.isError).not.toBe(true);
    const parsedToolResult = JSON.parse(callJson.result.content[0]!.text) as { status: string; score: number };
    expect(parsedToolResult.status).toBe("ok");
    expect(parsedToolResult.score).toBeGreaterThan(0);

    // Notification (no id) -> 202 empty body (Finding #9)
    const notifRes = await handler.fetch(
      new Request("https://citeready.oz1123.workers.dev/mcp", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${TEST_ENV.INTERNAL_API_KEY}`,
        },
        body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
      }),
      TEST_ENV
    );
    expect(notifRes.status).toBe(202);
    expect(await notifRes.text()).toBe("");

    // GET /mcp -> 405 Method Not Allowed (Finding #9)
    const getMcp = await handler.fetch(
      new Request("https://citeready.oz1123.workers.dev/mcp", {
        method: "GET",
        headers: { authorization: `Bearer ${TEST_ENV.INTERNAL_API_KEY}` },
      }),
      TEST_ENV
    );
    expect(getMcp.status).toBe(405);

    // Null params -> -32602 without crashing (Finding #9)
    const nullParams = await handler.fetch(
      new Request("https://citeready.oz1123.workers.dev/mcp", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${TEST_ENV.INTERNAL_API_KEY}`,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 9, method: "tools/call", params: null }),
      }),
      TEST_ENV
    );
    expect(nullParams.status).toBe(200);
    const nullParamsJson = (await nullParams.json()) as { error: { code: number } };
    expect(nullParamsJson.error.code).toBe(-32602);

    // Oversized JSON body -> 413 (Finding #13)
    const hugeBody = JSON.stringify({ url: "https://example.com/" + "a".repeat(70_000) });
    const tooLarge = await handler.fetch(
      new Request("https://citeready.oz1123.workers.dev/api/demo/audit", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "cf-connecting-ip": "198.51.100.99",
        },
        body: hugeBody,
      }),
      TEST_ENV
    );
    expect(tooLarge.status).toBe(413);
  });
});
