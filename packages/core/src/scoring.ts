import {
  AI_BOT_WEIGHTS,
  type AiBotName,
  type AuditFinding,
  type AuditSignals,
  type Grade,
  type PillarName,
  type PillarScore,
  type ScoreResult,
} from "./types.js";

function computeGrade(score: number): Grade {
  if (score >= 85) return "A";
  if (score >= 70) return "B";
  if (score >= 50) return "C";
  if (score >= 30) return "D";
  return "F";
}

export function scoreAudit(signals: AuditSignals): ScoreResult {
  const findings: AuditFinding[] = [];

  // Pillar 1: aiCrawlerAccess (25 pts)
  let crawlerBase = 0;
  const blockedBots: AiBotName[] = [];
  for (const [bot, weight] of Object.entries(AI_BOT_WEIGHTS) as Array<[AiBotName, number]>) {
    if (signals.robots.bots[bot] === "allowed") {
      crawlerBase += weight;
    } else {
      blockedBots.push(bot);
    }
  }
  if (blockedBots.length > 0) {
    const lost = 25 - crawlerBase;
    findings.push({
      id: "robots-ai-bots-blocked",
      pillar: "aiCrawlerAccess",
      severity: lost >= 12 ? "critical" : "high",
      impactPoints: lost,
      issue: `robots.txt blocks ${blockedBots.length} AI crawler(s): ${blockedBots.join(", ")}.`,
      howToFix: "Add explicit Allow: / directives for desired AI search crawlers in /robots.txt.",
    });
  }

  let crawlerDeductions = 0;
  if (signals.html.hasNoIndex) {
    crawlerDeductions += 15;
    findings.push({
      id: "page-noindex",
      pillar: "aiCrawlerAccess",
      severity: "critical",
      impactPoints: 15,
      issue: "Page sends a noindex directive (meta robots or X-Robots-Tag), preventing AI search indexing.",
      howToFix: "Remove 'noindex' from <meta name=\"robots\"> and X-Robots-Tag headers on public pages.",
    });
  }
  if (signals.html.hasNoAi) {
    crawlerDeductions += 10;
    findings.push({
      id: "page-noai",
      pillar: "aiCrawlerAccess",
      severity: "high",
      impactPoints: 10,
      issue: "Page sends a noai/noimageai directive opting out of AI ingestion.",
      howToFix: "Remove 'noai' / 'noimageai' directives if you want AI answer engines to cite this page.",
    });
  }
  const aiCrawlerScore = Math.max(0, crawlerBase - crawlerDeductions);

  // Pillar 2: llmsDiscovery (20 pts)
  let llmsScore = 0;
  if (signals.llms.exists && signals.llms.validContentType) {
    llmsScore += 10;
    if (signals.llms.hasH1) llmsScore += 2;
    if (signals.llms.hasBlockquote) llmsScore += 2;
    if (signals.llms.sectionCount >= 1) llmsScore += 3;
    if (signals.llms.linkCount >= 3) llmsScore += 2;
    if (signals.llms.hasLlmsFull) llmsScore += 1;

    if (llmsScore < 19) {
      findings.push({
        id: "llms-txt-incomplete",
        pillar: "llmsDiscovery",
        severity: "medium",
        impactPoints: 20 - llmsScore,
        issue: "/llms.txt exists but is missing llmstxt.org elements (H1, > summary, ## sections, or >=3 links).",
        howToFix: "Update /llms.txt to include a # Title, > blockquote summary, ## sections, and >=3 curated links.",
      });
    }
  } else {
    findings.push({
      id: "llms-txt-missing",
      pillar: "llmsDiscovery",
      severity: "high",
      impactPoints: 20,
      issue: signals.llms.exists
        ? "/llms.txt returned HTML instead of plain text/markdown (likely SPA fallback)."
        : "No /llms.txt discovery file found at domain root.",
      howToFix: "Publish the generated /llms.txt file at your domain root with Content-Type: text/markdown or text/plain.",
    });
  }

  // Pillar 3: structuredData (20 pts)
  let schemaScore = 0;
  const ld = signals.html.jsonLd;
  if (ld.validBlocks.length > 0 && ld.parseErrors === 0) {
    schemaScore += 5;
  } else if (ld.parseErrors > 0) {
    findings.push({
      id: "jsonld-parse-error",
      pillar: "structuredData",
      severity: "high",
      impactPoints: 5,
      issue: `Found ${ld.parseErrors} malformed JSON-LD script block(s) that AI parsers cannot read.`,
      howToFix: "Fix invalid JSON syntax inside <script type=\"application/ld+json\"> blocks.",
    });
  }
  if (ld.hasSchemaOrgContext) schemaScore += 3;
  if (ld.hasIdentityType) schemaScore += 5;
  if (ld.hasCitableType) schemaScore += 5;
  if (ld.hasCompleteIdentity) schemaScore += 2;

  if (ld.validBlocks.length === 0) {
    findings.push({
      id: "jsonld-missing",
      pillar: "structuredData",
      severity: "high",
      impactPoints: 20,
      issue: "No valid Schema.org JSON-LD structured data found on this page.",
      howToFix: "Embed the generated Organization + WebSite (+ FAQPage) JSON-LD script in <head>.",
    });
  } else if (!ld.hasIdentityType || !ld.hasCitableType) {
    const missingTypes: string[] = [];
    if (!ld.hasIdentityType) missingTypes.push("Organization/WebSite");
    if (!ld.hasCitableType) missingTypes.push("FAQPage/Article/Product/SoftwareApplication");
    findings.push({
      id: "jsonld-incomplete-types",
      pillar: "structuredData",
      severity: "medium",
      impactPoints: Math.max(2, 20 - schemaScore),
      issue: `JSON-LD is missing high-value AI citation types: ${missingTypes.join(" and ")}.`,
      howToFix: "Add Organization, WebSite, and a citable content schema (FAQPage/Article/Product) with url and name.",
    });
  }

  // Pillar 4: ssrContentVisibility (15 pts)
  let ssrScore = 0;
  if (signals.html.visibleWordCount >= 150) {
    ssrScore += 6;
  } else {
    findings.push({
      id: "low-ssr-word-count",
      pillar: "ssrContentVisibility",
      severity: signals.html.visibleWordCount < 50 ? "critical" : "medium",
      impactPoints: 6,
      issue: `Raw HTML contains only ${signals.html.visibleWordCount} visible words (<150 recommended for AI crawlers).`,
      howToFix: "Ensure core page copy is server-side rendered (SSR) or pre-rendered into static HTML.",
    });
  }
  if (!signals.html.isEmptySpaShell) {
    ssrScore += 5;
  } else {
    findings.push({
      id: "empty-spa-shell",
      pillar: "ssrContentVisibility",
      severity: "critical",
      impactPoints: 5,
      issue: "Page appears to be a client-rendered SPA shell (<div id=\"root\"> with minimal HTML content).",
      howToFix: "Enable SSR, SSG, or edge pre-rendering because most AI crawlers do not execute client-side JS.",
    });
  }
  if (signals.html.title.length > 0 && signals.html.metaDescription.length > 0) {
    ssrScore += 4;
  } else {
    findings.push({
      id: "missing-title-or-meta",
      pillar: "ssrContentVisibility",
      severity: "medium",
      impactPoints: 4,
      issue: "Missing <title> or <meta name=\"description\"> in raw HTML.",
      howToFix: "Add a clear, factual <title> and 120–160 character <meta name=\"description\">.",
    });
  }

  // Pillar 5: citabilityStructure (12 pts)
  let citabilityScore = 0;
  if (signals.html.h1Count === 1) {
    citabilityScore += 3;
  } else {
    findings.push({
      id: "h1-structure",
      pillar: "citabilityStructure",
      severity: "low",
      impactPoints: 3,
      issue: signals.html.h1Count === 0 ? "Page has no <h1> heading." : `Page has ${signals.html.h1Count} <h1> headings (expected 1).`,
      howToFix: "Use exactly one descriptive <h1> heading stating the page's core topic.",
    });
  }
  if (signals.html.leadParagraphWords >= 20 && signals.html.leadParagraphWords <= 120) {
    citabilityScore += 3;
  } else {
    findings.push({
      id: "lead-answer-paragraph",
      pillar: "citabilityStructure",
      severity: "medium",
      impactPoints: 3,
      issue: `Opening paragraph is ${signals.html.leadParagraphWords} words (ideal direct-answer lead is 20–120 words).`,
      howToFix: "Lead the page with a concise 20–120 word factual summary that AI engines can quote directly.",
    });
  }
  if (signals.html.h2Headings.length >= 1) {
    citabilityScore += 3;
  } else {
    findings.push({
      id: "missing-h2-hierarchy",
      pillar: "citabilityStructure",
      severity: "low",
      impactPoints: 3,
      issue: "No <h2> subheadings found to segment topics for RAG chunking.",
      howToFix: "Break content into clear <h2> / <h3> sections covering distinct sub-questions.",
    });
  }
  if (signals.html.hasListsOrTables || signals.html.questionHeadingCount >= 1) {
    citabilityScore += 3;
  } else {
    findings.push({
      id: "missing-lists-tables-faq",
      pillar: "citabilityStructure",
      severity: "low",
      impactPoints: 3,
      issue: "No structured lists, comparison tables, or Q&A headings detected.",
      howToFix: "Add bulleted facts, comparison tables, or explicit FAQ headings to boost citation rate.",
    });
  }

  // Pillar 6: canonicalAndDiscovery (8 pts)
  let discoveryScore = 0;
  if (signals.html.canonical) {
    discoveryScore += 3;
  } else {
    findings.push({
      id: "missing-canonical",
      pillar: "canonicalAndDiscovery",
      severity: "low",
      impactPoints: 3,
      issue: "Missing <link rel=\"canonical\"> tag.",
      howToFix: `Add <link rel="canonical" href="${signals.finalUrl}"> inside <head>.`,
    });
  }
  if (signals.sitemapFound || signals.robots.sitemaps.length > 0) {
    discoveryScore += 3;
  } else {
    findings.push({
      id: "missing-sitemap",
      pillar: "canonicalAndDiscovery",
      severity: "medium",
      impactPoints: 3,
      issue: "No XML sitemap discovered in /robots.txt or at /sitemap.xml.",
      howToFix: "Publish /sitemap.xml and declare its URL with 'Sitemap:' in /robots.txt.",
    });
  }
  if (signals.html.ogTitle && signals.html.ogDescription && signals.html.lang) {
    discoveryScore += 2;
  } else {
    findings.push({
      id: "missing-og-or-lang",
      pillar: "canonicalAndDiscovery",
      severity: "low",
      impactPoints: 2,
      issue: "Incomplete OpenGraph metadata (og:title / og:description) or missing <html lang>.",
      howToFix: "Set <html lang=\"en\"> (or site language) plus og:title and og:description meta tags.",
    });
  }

  const pillars: Record<PillarName, PillarScore> = {
    aiCrawlerAccess: {
      score: aiCrawlerScore,
      maxScore: 25,
      details: {
        robotsFound: signals.robots.found,
        blockedBots,
        hasNoIndex: signals.html.hasNoIndex,
        hasNoAi: signals.html.hasNoAi,
      },
    },
    llmsDiscovery: {
      score: llmsScore,
      maxScore: 20,
      details: { ...signals.llms },
    },
    structuredData: {
      score: schemaScore,
      maxScore: 20,
      details: {
        validBlockCount: ld.validBlocks.length,
        parseErrors: ld.parseErrors,
        types: ld.types,
      },
    },
    ssrContentVisibility: {
      score: ssrScore,
      maxScore: 15,
      details: {
        visibleWordCount: signals.html.visibleWordCount,
        isEmptySpaShell: signals.html.isEmptySpaShell,
        hasTitle: signals.html.title.length > 0,
        hasMetaDescription: signals.html.metaDescription.length > 0,
      },
    },
    citabilityStructure: {
      score: citabilityScore,
      maxScore: 12,
      details: {
        h1Count: signals.html.h1Count,
        leadParagraphWords: signals.html.leadParagraphWords,
        h2Count: signals.html.h2Headings.length,
        hasListsOrTables: signals.html.hasListsOrTables,
        questionHeadingCount: signals.html.questionHeadingCount,
      },
    },
    canonicalAndDiscovery: {
      score: discoveryScore,
      maxScore: 8,
      details: {
        hasCanonical: Boolean(signals.html.canonical),
        sitemapFound: signals.sitemapFound || signals.robots.sitemaps.length > 0,
        hasOg: Boolean(signals.html.ogTitle && signals.html.ogDescription),
        lang: signals.html.lang,
      },
    },
  };

  const totalScore =
    aiCrawlerScore + llmsScore + schemaScore + ssrScore + citabilityScore + discoveryScore;

  const sortedFindings = [...findings].sort((a, b) => b.impactPoints - a.impactPoints);
  const priorityFixes = sortedFindings.slice(0, 5);

  return {
    totalScore,
    grade: computeGrade(totalScore),
    pillars,
    findings: sortedFindings,
    priorityFixes,
  };
}
