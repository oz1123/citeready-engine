import { describe, expect, it } from "vitest";
import { evaluateRobotsTxt } from "../src/parsers/robots.js";
import { parseLlmsTxt } from "../src/parsers/llms.js";
import { analyzeHtml } from "../src/parsers/html.js";
import { extractSitemapUrls } from "../src/parsers/sitemap.js";

describe("evaluateRobotsTxt", () => {
  it("applies specific-agent override over wildcard and longest-match path precedence (Review Focus #3)", () => {
    const robots = `
User-agent: *
Disallow: /

User-agent: GPTBot
Disallow: /private/
Allow: /

User-agent: ClaudeBot
Allow: /docs/
Disallow: /docs/secret/

Sitemap: https://example.com/custom-sitemap.xml
`;
    const res = evaluateRobotsTxt(robots, "/docs/guide");
    expect(res.bots["GPTBot"]).toBe("allowed");
    expect(res.bots["ClaudeBot"]).toBe("allowed");
    expect(res.bots["PerplexityBot"]).toBe("blocked");
    expect(res.sitemaps).toContain("https://example.com/custom-sitemap.xml");

    const secretRes = evaluateRobotsTxt(robots, "/docs/secret/plan");
    expect(secretRes.bots["ClaudeBot"]).toBe("blocked");
  });

  it("treats missing robots.txt as allowed for all 8 AI bots", () => {
    const res = evaluateRobotsTxt(null, "/");
    expect(res.found).toBe(false);
    expect(Object.keys(res.bots)).toHaveLength(8);
    expect(Object.values(res.bots).every((v) => v === "allowed")).toBe(true);
  });
});

describe("parseLlmsTxt", () => {
  it("scores a spec-compliant llms.txt with H1, blockquote, sections, and links", () => {
    const md = `# Acme Cloud
> Acme Cloud provides serverless databases for modern teams.

## Docs
- [Quickstart](https://acme.dev/docs/quickstart): Get started in 2 minutes
- [Pricing](https://acme.dev/pricing): Transparent usage pricing
- [API Reference](https://acme.dev/api): Complete REST & MCP reference
`;
    const res = parseLlmsTxt(md, "text/plain; charset=utf-8", true);
    expect(res.exists).toBe(true);
    expect(res.validContentType).toBe(true);
    expect(res.hasH1).toBe(true);
    expect(res.hasBlockquote).toBe(true);
    expect(res.sectionCount).toBe(1);
    expect(res.linkCount).toBe(3);
    expect(res.hasLlmsFull).toBe(true);
  });

  it("rejects HTML 200 fallback pages masquerading as llms.txt", () => {
    const res = parseLlmsTxt("<!DOCTYPE html><html><body>Not found</body></html>", "text/html", false);
    expect(res.exists).toBe(true);
    expect(res.validContentType).toBe(false);
  });
});

describe("analyzeHtml", () => {
  it("handles malformed JSON-LD gracefully without throwing (Review Focus #3)", () => {
    const html = `<!doctype html>
<html lang="en">
<head>
  <title>Test Site</title>
  <meta name="description" content="A helpful description.">
  <script type="application/ld+json">{ invalid json here </script>
  <script type="application/ld+json">{"@context":"https://schema.org","@type":"Organization","name":"TestCo","url":"https://test.co"}</script>
</head>
<body>
  <h1>What is TestCo?</h1>
  <p>TestCo is a cloud monitoring platform built for engineering teams who need reliable uptime alerts across global regions in real time.</p>
  <h2>How does pricing work?</h2>
  <ul><li>Free tier</li><li>Pro tier</li></ul>
</body>
</html>`;
    const res = analyzeHtml(html, "https://test.co/", {});
    expect(res.jsonLd.validBlocks).toHaveLength(1);
    expect(res.jsonLd.parseErrors).toBe(1);
    expect(res.jsonLd.types).toContain("Organization");
    expect(res.h1Count).toBe(1);
    expect(res.questionHeadingCount).toBeGreaterThanOrEqual(1);
    expect(res.hasListsOrTables).toBe(true);
  });

  it("detects empty SPA shells and noindex/noai directives from meta and headers", () => {
    const spaHtml = `<!doctype html><html><head><title>App</title><meta name="robots" content="noindex, nofollow"></head><body><div id="root"></div><script src="/bundle.js"></script></body></html>`;
    const res = analyzeHtml(spaHtml, "https://spa.example.com/", {
      "x-robots-tag": "noai, noimageai",
    });
    expect(res.isEmptySpaShell).toBe(true);
    expect(res.hasNoIndex).toBe(true);
    expect(res.hasNoAi).toBe(true);
  });
});

describe("extractSitemapUrls", () => {
  it("extracts same-origin URLs up to limit", () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>https://example.com/</loc></url>
  <url><loc>https://example.com/pricing</loc></url>
  <url><loc>https://evil.other.com/phish</loc></url>
  <url><loc>https://example.com/docs</loc></url>
</urlset>`;
    const urls = extractSitemapUrls(xml, "https://example.com", 2);
    expect(urls).toEqual(["https://example.com/", "https://example.com/pricing"]);
  });
});
