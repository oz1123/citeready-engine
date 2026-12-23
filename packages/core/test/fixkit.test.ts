import { describe, expect, it } from "vitest";
import { generateFixKit, redactFixKitForDemo } from "../src/fixkit.js";
import { scoreAudit } from "../src/scoring.js";
import type { AuditSignals } from "../src/types.js";

function makeSampleSignals(): AuditSignals {
  return {
    url: "https://acme.example.com/",
    finalUrl: "https://acme.example.com/",
    origin: "https://acme.example.com",
    robots: {
      found: true,
      raw: "User-agent: *\nDisallow: /\n",
      sitemaps: [],
      bots: {
        "OAI-SearchBot": "blocked",
        PerplexityBot: "blocked",
        GPTBot: "blocked",
        ClaudeBot: "blocked",
        "Claude-SearchBot": "blocked",
        "Google-Extended": "blocked",
        "Applebot-Extended": "blocked",
        CCBot: "blocked",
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
      title: "Acme Analytics — Real-Time Revenue Telemetry",
      metaDescription: "Track MRR, churn, and cohort retention with one SQL query.",
      lang: "en",
      canonical: "https://acme.example.com/",
      ogTitle: "Acme Analytics",
      ogDescription: "Track MRR, churn, and cohort retention.",
      hasNoIndex: false,
      hasNoAi: false,
      visibleWordCount: 280,
      isEmptySpaShell: false,
      h1Count: 1,
      h1Text: "Real-Time Revenue Telemetry for SaaS",
      h2Headings: ["How does Acme work?", "What does Acme cost?"],
      h3Headings: [],
      leadParagraphWords: 38,
      hasListsOrTables: true,
      questionHeadingCount: 2,
      internalLinks: [
        { url: "https://acme.example.com/docs", text: "Documentation" },
        { url: "https://acme.example.com/pricing", text: "Pricing" },
        { url: "https://acme.example.com/about", text: "About Us" },
      ],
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
    sitemapUrls: [
      "https://acme.example.com/",
      "https://acme.example.com/docs",
      "https://acme.example.com/pricing",
    ],
    sitemapFound: true,
  };
}

describe("generateFixKit", () => {
  it("generates spec-compliant llms.txt, robots.txt AI patch, and valid JSON-LD including FAQPage", () => {
    const signals = makeSampleSignals();
    const score = scoreAudit(signals);
    const kit = generateFixKit(signals, score);

    expect(kit.llmsTxt).toMatch(/^# Acme Analytics/);
    expect(kit.llmsTxt).toContain("> Track MRR, churn, and cohort retention");
    expect(kit.llmsTxt).toContain("## Key Pages");
    expect(kit.llmsTxt).toContain("https://acme.example.com/docs");

    expect(kit.robotsTxtPatch).toContain("User-agent: OAI-SearchBot");
    expect(kit.robotsTxtPatch).toContain("User-agent: PerplexityBot");
    expect(kit.robotsTxtPatch).toContain("Allow: /");
    expect(kit.robotsTxtPatch).toContain("Sitemap: https://acme.example.com/sitemap.xml");

    // Extract JSON from <script type="application/ld+json">...</script> and assert valid JSON
    const match = kit.jsonLdSnippet.match(
      /<script type="application\/ld\+json">\s*([\s\S]*?)\s*<\/script>/
    );
    expect(match).not.toBeNull();
    const parsed = JSON.parse(match![1]!);
    expect(parsed["@context"]).toBe("https://schema.org");
    expect(Array.isArray(parsed["@graph"])).toBe(true);
    const types = parsed["@graph"].map((n: { "@type": string }) => n["@type"]);
    expect(types).toContain("Organization");
    expect(types).toContain("WebSite");
    expect(types).toContain("FAQPage");
    expect(kit.priorityFixes.length).toBeGreaterThan(0);
  });

  it("redacts full Fix Kit artifacts server-side for demo endpoint (Review Focus #4)", () => {
    const signals = makeSampleSignals();
    const score = scoreAudit(signals);
    const full = generateFixKit(signals, score);
    const redacted = redactFixKitForDemo(full);

    expect(redacted.redacted).toBe(true);
    expect(redacted.llmsTxtPreview.split("\n").length).toBeLessThanOrEqual(9);
    expect(redacted.robotsTxtSummary).toContain("bots");
    expect(redacted.jsonLdTypes).toContain("Organization");
    expect("llmsTxt" in redacted).toBe(false);
    expect("jsonLdSnippet" in redacted).toBe(false);
  });
});
