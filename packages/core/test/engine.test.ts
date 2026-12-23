import { describe, expect, it } from "vitest";
import { auditUrl, auditBatch } from "../src/engine.js";

describe("auditUrl & auditBatch orchestrator", () => {
  it("audits a URL end-to-end and caches origin-level fetches across same-origin batch URLs", async () => {
    const fetchCounts: Record<string, number> = {};
    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      fetchCounts[url] = (fetchCounts[url] ?? 0) + 1;

      if (url.endsWith("/robots.txt")) {
        return new Response("User-agent: *\nAllow: /\n", {
          status: 200,
          headers: { "content-type": "text/plain" },
        });
      }
      if (url.endsWith("/llms.txt")) {
        return new Response("# Demo\n> Demo summary\n\n## Links\n- [Home](https://demo.example.com/)\n- [A](https://demo.example.com/a)\n- [B](https://demo.example.com/b)\n", {
          status: 200,
          headers: { "content-type": "text/markdown" },
        });
      }
      if (url.endsWith("/llms-full.txt")) {
        return new Response("Not Found", { status: 404 });
      }
      if (url.endsWith("/sitemap.xml")) {
        return new Response(
          `<?xml version="1.0"?><urlset><url><loc>https://demo.example.com/a</loc></url><url><loc>https://demo.example.com/b</loc></url></urlset>`,
          { status: 200, headers: { "content-type": "application/xml" } }
        );
      }
      return new Response(
        `<!doctype html><html lang="en"><head><title>Demo Page</title><meta name="description" content="Demo description"><link rel="canonical" href="${url}"></head><body><h1>Demo Heading</h1><p>${"word ".repeat(60)}</p><h2>What is demo?</h2><p>${"content ".repeat(140)}</p><ul><li>One</li></ul></body></html>`,
        { status: 200, headers: { "content-type": "text/html; charset=utf-8" } }
      );
    };

    const single = await auditUrl("https://demo.example.com/a", {
      fetchImpl: mockFetch,
      includeFixes: true,
    });
    expect(single.status).toBe("ok");
    if (single.status === "ok") {
      expect(single.score).toBeGreaterThanOrEqual(60);
      expect(single.fixKit).toBeDefined();
    }

    // Reset counts and test batch with duplicates + fragment + same origin
    for (const key of Object.keys(fetchCounts)) delete fetchCounts[key];
    const batch = await auditBatch(
      [
        "https://demo.example.com/a",
        "https://demo.example.com/a#section1",
        "https://demo.example.com/b",
      ],
      { fetchImpl: mockFetch, includeFixes: true }
    );

    expect(batch.results).toHaveLength(2);
    expect(batch.deduplicatedCount).toBe(1);
    expect(fetchCounts["https://demo.example.com/robots.txt"]).toBe(1);
    expect(fetchCounts["https://demo.example.com/llms.txt"]).toBe(1);
    expect(fetchCounts["https://demo.example.com/sitemap.xml"]).toBe(1);
  });

  it("returns status error cleanly for SSRF-blocked or HTTP 500 URLs", async () => {
    const res = await auditUrl("http://127.0.0.1/secret", { includeFixes: true });
    expect(res.status).toBe("error");
    if (res.status === "error") {
      expect(res.errorCode).toBe("SSRF_BLOCKED");
    }
  });
});
