import type { AuditSignals, FixKit, RedactedFixKit, ScoreResult } from "./types.js";

function sanitizeSingleLine(input: string): string {
  return input.replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").trim();
}

function escapeMarkdownUrl(url: string): string {
  return url.replace(/\(/g, "%28").replace(/\)/g, "%29").replace(/\s+/g, "%20");
}

function cleanBrandName(signals: AuditSignals): string {
  const raw = signals.html.ogTitle || signals.html.title || signals.html.h1Text;
  if (raw) {
    const single = sanitizeSingleLine(raw);
    const firstSegment = single.split(/\s+[|\-–—:]\s+/)[0]?.trim();
    if (firstSegment && firstSegment.length >= 2) return firstSegment;
    return single;
  }
  return new URL(signals.origin).hostname.replace(/^www\./, "");
}

function buildLlmsTxt(signals: AuditSignals): string {
  const brand = cleanBrandName(signals);
  const summary = sanitizeSingleLine(
    signals.html.metaDescription ||
      signals.html.ogDescription ||
      `${brand} official website and documentation (${signals.origin}).`
  );

  const linkMap = new Map<string, string>();
  linkMap.set(signals.finalUrl, sanitizeSingleLine(signals.html.title || "Home"));

  for (const link of signals.html.internalLinks) {
    if (!linkMap.has(link.url) && linkMap.size < 12) {
      linkMap.set(link.url, sanitizeSingleLine(link.text || link.url));
    }
  }
  for (const smUrl of signals.sitemapUrls) {
    if (!linkMap.has(smUrl) && linkMap.size < 15) {
      try {
        const p = new URL(smUrl).pathname.replace(/^\/|\/$/g, "") || "Home";
        linkMap.set(smUrl, sanitizeSingleLine(p.replace(/[-_/]+/g, " ")));
      } catch {
        linkMap.set(smUrl, sanitizeSingleLine(smUrl));
      }
    }
  }

  const lines: string[] = [
    `# ${brand}`,
    "",
    `> ${summary}`,
    "",
    "## Key Pages",
  ];

  for (const [url, label] of linkMap.entries()) {
    const safeLabel = sanitizeSingleLine(label.replace(/[\[\]]/g, " ")) || url;
    lines.push(`- [${safeLabel}](${escapeMarkdownUrl(url)})`);
  }

  if (signals.html.h2Headings.length > 0) {
    lines.push("", "## Core Topics");
    for (const h2 of signals.html.h2Headings.slice(0, 8)) {
      const cleanH2 = sanitizeSingleLine(h2);
      if (cleanH2) lines.push(`- ${cleanH2}`);
    }
  }

  return lines.join("\n") + "\n";
}

function buildRobotsTxtPatch(signals: AuditSignals): string {
  const targetBots = [
    "OAI-SearchBot",
    "PerplexityBot",
    "Claude-SearchBot",
    "GPTBot",
    "ClaudeBot",
  ] as const;

  const lines: string[] = [
    "# CiteReady AI Search Visibility Patch — append to /robots.txt",
  ];
  for (const bot of targetBots) {
    lines.push(`User-agent: ${bot}`, "Allow: /", "");
  }

  const sitemapUrl = signals.robots.sitemaps[0] ?? `${signals.origin}/sitemap.xml`;
  lines.push(`Sitemap: ${sitemapUrl}`);
  return lines.join("\n") + "\n";
}

function buildJsonLdSnippet(signals: AuditSignals): string {
  const brand = cleanBrandName(signals);
  const description = sanitizeSingleLine(
    signals.html.metaDescription ||
      signals.html.ogDescription ||
      `${brand} official site.`
  );

  const graph: Record<string, unknown>[] = [
    {
      "@type": "Organization",
      "@id": `${signals.origin}/#organization`,
      name: brand,
      url: signals.origin,
      description,
    },
    {
      "@type": "WebSite",
      "@id": `${signals.origin}/#website`,
      name: brand,
      url: signals.origin,
      publisher: { "@id": `${signals.origin}/#organization` },
    },
  ];

  const questionHeadings = [...signals.html.h2Headings, ...signals.html.h3Headings].filter(
    (h) => h.includes("?") || /^(what|how|why|when|where|who|which|can|does|is|are)\b/i.test(h)
  );

  if (questionHeadings.length > 0) {
    graph.push({
      "@type": "FAQPage",
      "@id": `${signals.finalUrl}#faq`,
      mainEntity: questionHeadings.slice(0, 5).map((q) => {
        const cleanQ = sanitizeSingleLine(q);
        return {
          "@type": "Question",
          name: cleanQ.endsWith("?") ? cleanQ : `${cleanQ}?`,
          acceptedAnswer: {
            "@type": "Answer",
            text: `Replace with a concise 2-3 sentence factual answer from ${signals.finalUrl}.`,
          },
        };
      }),
    });
  }

  const payload = {
    "@context": "https://schema.org",
    "@graph": graph,
  };

  const safeJson = JSON.stringify(payload, null, 2).replace(/<\/script/gi, "<\\/script");
  return `<script type="application/ld+json">\n${safeJson}\n</script>`;
}

export function generateFixKit(signals: AuditSignals, score: ScoreResult): FixKit {
  return {
    llmsTxt: buildLlmsTxt(signals),
    robotsTxtPatch: buildRobotsTxtPatch(signals),
    jsonLdSnippet: buildJsonLdSnippet(signals),
    priorityFixes: score.priorityFixes,
  };
}

export function redactFixKitForDemo(fixKit: FixKit): RedactedFixKit {
  const llmsLines = fixKit.llmsTxt.split("\n");
  const llmsTxtPreview =
    llmsLines.length > 8
      ? `${llmsLines.slice(0, 8).join("\n")}\n... [truncated — full /llms.txt included in API / Apify / MCPize]`
      : fixKit.llmsTxt;

  const botMatches = fixKit.robotsTxtPatch.match(/^User-agent:\s+.+$/gm) ?? [];
  const robotsTxtSummary = `Ready-to-paste patch configuring ${botMatches.length} AI bots + Sitemap directive (locked in public demo).`;

  const jsonLdTypes: string[] = [];
  const match = fixKit.jsonLdSnippet.match(
    /<script type="application\/ld\+json">\s*([\s\S]*?)\s*<\/script>/
  );
  if (match?.[1]) {
    try {
      const parsed = JSON.parse(match[1]) as { "@graph"?: Array<{ "@type"?: string }> };
      for (const node of parsed["@graph"] ?? []) {
        if (typeof node["@type"] === "string") jsonLdTypes.push(node["@type"]);
      }
    } catch {
      // ignore
    }
  }

  return {
    redacted: true,
    llmsTxtPreview,
    robotsTxtSummary,
    jsonLdTypes,
    priorityFixes: fixKit.priorityFixes,
    upgradeNote:
      "Full copy-paste Auto-Fix Kit (llms.txt, robots.txt patch, and validated Schema.org JSON-LD) is unlocked via Apify Store, MCPize, or RapidAPI.",
  };
}
