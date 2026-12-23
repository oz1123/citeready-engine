import { describe, expect, it } from "vitest";
import { scoreAudit } from "../src/scoring.js";
import type { AuditSignals } from "../src/types.js";

function makePerfectSignals(): AuditSignals {
  return {
    url: "https://perfect.example.com/",
    finalUrl: "https://perfect.example.com/",
    origin: "https://perfect.example.com",
    robots: {
      found: true,
      raw: "User-agent: *\nAllow: /\nSitemap: https://perfect.example.com/sitemap.xml\n",
      sitemaps: ["https://perfect.example.com/sitemap.xml"],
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
      exists: true,
      validContentType: true,
      hasH1: true,
      hasBlockquote: true,
      sectionCount: 2,
      linkCount: 5,
      hasLlmsFull: true,
    },
    html: {
      title: "Perfect Cloud — Fast Edge Database",
      metaDescription: "Serverless SQL database on the edge with sub-10ms latency.",
      lang: "en",
      canonical: "https://perfect.example.com/",
      ogTitle: "Perfect Cloud",
      ogDescription: "Serverless SQL database on the edge.",
      hasNoIndex: false,
      hasNoAi: false,
      visibleWordCount: 350,
      isEmptySpaShell: false,
      h1Count: 1,
      h1Text: "Perfect Cloud Edge Database",
      h2Headings: ["Why Perfect Cloud?", "Pricing Overview"],
      h3Headings: ["Developer Tier"],
      leadParagraphWords: 45,
      hasListsOrTables: true,
      questionHeadingCount: 1,
      internalLinks: [
        { url: "https://perfect.example.com/docs", text: "Documentation" },
        { url: "https://perfect.example.com/pricing", text: "Pricing" },
      ],
      jsonLd: {
        validBlocks: [
          {
            "@context": "https://schema.org",
            "@type": "Organization",
            name: "Perfect Cloud",
            url: "https://perfect.example.com",
            sameAs: ["https://github.com/perfect"],
          },
          {
            "@context": "https://schema.org",
            "@type": "FAQPage",
            mainEntity: [],
          },
        ],
        parseErrors: 0,
        hasSchemaOrgContext: true,
        types: ["Organization", "FAQPage"],
        hasIdentityType: true,
        hasCitableType: true,
        hasCompleteIdentity: true,
      },
    },
    sitemapUrls: ["https://perfect.example.com/", "https://perfect.example.com/docs"],
    sitemapFound: true,
  };
}

describe("scoreAudit (6-pillar 0-100 rubric)", () => {
  it("scores a fully compliant site 100/100 Grade A", () => {
    const res = scoreAudit(makePerfectSignals());
    expect(res.totalScore).toBe(100);
    expect(res.grade).toBe("A");
    expect(res.pillars.aiCrawlerAccess.score).toBe(25);
    expect(res.pillars.llmsDiscovery.score).toBe(20);
    expect(res.pillars.structuredData.score).toBe(20);
    expect(res.pillars.ssrContentVisibility.score).toBe(15);
    expect(res.pillars.citabilityStructure.score).toBe(12);
    expect(res.pillars.canonicalAndDiscovery.score).toBe(8);
    expect(res.findings).toHaveLength(0);
  });

  it("deducts 15 pts for noindex and 10 pts for noai on Pillar 1, floored at 0 (Review Focus)", () => {
    const signals = makePerfectSignals();
    signals.html.hasNoIndex = true;
    const noIndexRes = scoreAudit(signals);
    expect(noIndexRes.pillars.aiCrawlerAccess.score).toBe(10);
    expect(noIndexRes.findings.some((f) => f.id === "page-noindex" && f.severity === "critical")).toBe(true);

    signals.html.hasNoAi = true;
    const bothRes = scoreAudit(signals);
    expect(bothRes.pillars.aiCrawlerAccess.score).toBe(0);
    expect(bothRes.findings.some((f) => f.id === "page-noai" && f.severity === "high")).toBe(true);
  });

  it("scores a blocked empty SPA with no llms.txt or schema as Grade F and orders priorityFixes by impact", () => {
    const signals = makePerfectSignals();
    for (const k of Object.keys(signals.robots.bots) as Array<keyof typeof signals.robots.bots>) {
      signals.robots.bots[k] = "blocked";
    }
    signals.llms = {
      exists: false,
      validContentType: false,
      hasH1: false,
      hasBlockquote: false,
      sectionCount: 0,
      linkCount: 0,
      hasLlmsFull: false,
    };
    signals.html.jsonLd = {
      validBlocks: [],
      parseErrors: 0,
      hasSchemaOrgContext: false,
      types: [],
      hasIdentityType: false,
      hasCitableType: false,
      hasCompleteIdentity: false,
    };
    signals.html.visibleWordCount = 12;
    signals.html.isEmptySpaShell = true;
    signals.html.title = "";
    signals.html.metaDescription = "";
    signals.html.h1Count = 0;
    signals.html.h2Headings = [];
    signals.html.leadParagraphWords = 5;
    signals.html.hasListsOrTables = false;
    signals.html.questionHeadingCount = 0;
    signals.html.canonical = null;
    signals.html.ogTitle = null;
    signals.html.lang = null;
    signals.sitemapFound = false;
    signals.robots.sitemaps = [];

    const res = scoreAudit(signals);
    expect(res.totalScore).toBe(0);
    expect(res.grade).toBe("F");
    expect(res.priorityFixes.length).toBeGreaterThan(0);
    expect(res.priorityFixes.length).toBeLessThanOrEqual(5);
    for (let i = 1; i < res.priorityFixes.length; i++) {
      expect(res.priorityFixes[i - 1]!.impactPoints).toBeGreaterThanOrEqual(res.priorityFixes[i]!.impactPoints);
    }
  });
});
