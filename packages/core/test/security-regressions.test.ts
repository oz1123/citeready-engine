import { describe, expect, it } from "vitest";
import { validatePublicUrl, SsrfError } from "../src/ssrf.js";
import { evaluateRobotsTxt } from "../src/parsers/robots.js";
import { analyzeHtml } from "../src/parsers/html.js";
import { parseSitemapXml } from "../src/parsers/sitemap.js";
import { generateFixKit } from "../src/fixkit.js";
import { scoreAudit } from "../src/scoring.js";
import { createSafeNodeFetch } from "../../../adapters/shared/node-safe-fetch.js";
import type { AuditSignals } from "../src/types.js";

describe("Carbon Pro Security & Correctness Regressions", () => {
  it("blocks all IPv6 SSRF bypass forms while allowing unpadded public IPv6 hextets (Finding #3)", () => {
    const blocked = [
      "http://[::127.0.0.1]/",
      "http://[::169.254.169.254]/",
      "http://[::ffff:0:127.0.0.1]/",
      "http://[64:ff9b::169.254.169.254]/",
      "http://[64:ff9b:1::1]/",
      "http://[2002:a9fe:a9fe::]/",
      "http://[ff02::1]/",
    ];
    for (const url of blocked) {
      expect(() => validatePublicUrl(url), `must block ${url}`).toThrow(SsrfError);
    }

    // Unpadded hextets 0x0fc0 and 0x0fe8 are NOT fc00::/7 or fe80::/10
    expect(validatePublicUrl("http://[fc0::1]/").hostname).toBe("[fc0::1]");
    expect(validatePublicUrl("http://[fe8::1]/").hostname).toBe("[fe8::1]");
  });

  it("blocks DNS-based SSRF to private/metadata IPs in Node adapters (Finding #1)", async () => {
    const safeFetch = createSafeNodeFetch({
      lookupImpl: async () => [{ address: "169.254.169.254", family: 4 }],
    });

    await expect(safeFetch("http://169.254.169.254.nip.io/latest/meta-data/")).rejects.toThrow(
      SsrfError
    );

    const safeFetchV6 = createSafeNodeFetch({
      lookupImpl: async () => [{ address: "::1", family: 6 }],
    });
    await expect(safeFetchV6("http://localtest.me/")).rejects.toThrow(SsrfError);
  });

  it("matches adversarial robots.txt wildcards in linear/bounded time without ReDoS (Finding #2)", () => {
    const evilRule = "/" + "a*".repeat(25) + "b$";
    const robots = `User-agent: *\nDisallow: ${evilRule}\n`;
    const targetPath = "/" + "a".repeat(60);

    const start = performance.now();
    const res = evaluateRobotsTxt(robots, targetPath);
    const elapsedMs = performance.now() - start;

    expect(res.bots["GPTBot"]).toBe("allowed");
    expect(elapsedMs).toBeLessThan(50);
  });

  it("scans adversarial unclosed HTML comments/scripts/tags in linear O(n) time (Finding #4)", () => {
    const cases = [
      "<!--".repeat(4000),
      "<script>".repeat(4000),
      "<div ".repeat(4000),
    ];

    for (const payload of cases) {
      const start = performance.now();
      const res = analyzeHtml(payload, "https://example.com/", {});
      const elapsedMs = performance.now() - start;
      expect(elapsedMs).toBeLessThan(100);
      expect(res.visibleWordCount).toBeGreaterThanOrEqual(0);
    }
  });

  it("ignores <meta noindex> inside <script>, honors content='none', and validates canonical URLs (Finding #12)", () => {
    const html = `<!doctype html>
<html lang="en">
<head>
  <title>Clean Page</title>
  <meta name="description" content="a > b comparison guide">
  <link rel="canonical" href="not a valid url :::">
  <script>const example = '<meta name="robots" content="noindex"><!-- fake comment';</script>
  <script type="application/ld+json">{"@context":"https://schema.org","@type":"Organization","name":"CleanCo","url":"https://clean.example.com"}</script>
</head>
<body><h1>Clean Page</h1><p>Real server rendered text.</p></body>
</html>`;

    const res = analyzeHtml(html, "https://clean.example.com/", {});
    expect(res.hasNoIndex).toBe(false);
    expect(res.metaDescription).toBe("a > b comparison guide");
    expect(res.canonical).toBeNull();
    expect(res.jsonLd.validBlocks).toHaveLength(1);

    const noneHtml = `<html><head><meta name="GPTBot" content="none"></head><body>Hi</body></html>`;
    expect(analyzeHtml(noneHtml, "https://clean.example.com/", {}).hasNoIndex).toBe(true);
  });

  it("handles sitemapindex, CDATA, and XML entities without treating .xml as HTML pages (Finding #10)", () => {
    const indexXml = `<?xml version="1.0"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <sitemap><loc><![CDATA[https://example.com/sitemap-posts.xml]]></loc></sitemap>
</sitemapindex>`;
    const parsedIndex = parseSitemapXml(indexXml, "https://example.com", 50);
    expect(parsedIndex.isSitemapIndex).toBe(true);
    expect(parsedIndex.pageUrls).toHaveLength(0);
    expect(parsedIndex.childSitemaps).toEqual(["https://example.com/sitemap-posts.xml"]);

    const urlsetXml = `<urlset><url><loc><![CDATA[https://example.com/search?a=1&amp;b=2]]></loc></url></urlset>`;
    const parsedSet = parseSitemapXml(urlsetXml, "https://example.com", 50);
    expect(parsedSet.pageUrls).toEqual(["https://example.com/search?a=1&b=2"]);
  });

  it("sanitizes newlines and parentheses in generated llms.txt (Finding #16)", () => {
    const signals: AuditSignals = {
      url: "https://example.com/",
      finalUrl: "https://example.com/",
      origin: "https://example.com",
      robots: {
        found: false,
        raw: null,
        sitemaps: [],
        bots: {
          "OAI-SearchBot": "allowed",
          PerplexityBot: "allowed",
          GPTBot: "allowed",
          ClaudeBot: "allowed",
          "Claude-SearchBot": "allowed",
          "Google-Extended": "allowed",
          "Applebot-Extended": "allowed",
          CCBot: "allowed",
        },
      },
      llms: {
        exists: false,
        validContentType: false,
        hasH1: false,
        hasBlockquote: false,
        sectionCount: 0,
        linkCount: 0,
        hasLlmsFull: false,
      },
      html: {
        title: "Acme\nMultiline Brand",
        metaDescription: "Line one\nLine two summary",
        lang: "en",
        canonical: "https://example.com/",
        ogTitle: null,
        ogDescription: null,
        hasNoIndex: false,
        hasNoAi: false,
        visibleWordCount: 200,
        isEmptySpaShell: false,
        h1Count: 1,
        h1Text: "Acme",
        h2Headings: [],
        h3Headings: [],
        leadParagraphWords: 30,
        hasListsOrTables: true,
        questionHeadingCount: 0,
        internalLinks: [{ url: "https://example.com/wiki/Foo_(bar)", text: "Foo [bar]" }],
        jsonLd: {
          validBlocks: [],
          parseErrors: 0,
          hasSchemaOrgContext: false,
          types: [],
          hasIdentityType: false,
          hasCitableType: false,
          hasCompleteIdentity: false,
        },
      },
      sitemapUrls: [],
      sitemapFound: false,
    };

    const kit = generateFixKit(signals, scoreAudit(signals));
    const lines = kit.llmsTxt.split("\n");
    expect(lines[0]).toBe("# Acme Multiline Brand");
    expect(lines[2]).toBe("> Line one Line two summary");
    expect(kit.llmsTxt).toContain("https://example.com/wiki/Foo_%28bar%29");
  });
});
