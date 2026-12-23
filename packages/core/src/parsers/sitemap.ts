const LOC_RE = /<loc>\s*(?:<!\[CDATA\[([\s\S]*?)\]\]>|([^<]+))\s*<\/loc>/gi;

function decodeXmlEntities(input: string): string {
  return input
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'");
}

function isSitemapXmlUrl(u: URL): boolean {
  const path = u.pathname.toLowerCase();
  return path.endsWith(".xml") || path.endsWith(".xml.gz");
}

export interface ParsedSitemap {
  isSitemapIndex: boolean;
  pageUrls: string[];
  childSitemaps: string[];
}

export function parseSitemapXml(
  xml: string | null,
  origin: string,
  limit = 50
): ParsedSitemap {
  if (!xml) {
    return { isSitemapIndex: false, pageUrls: [], childSitemaps: [] };
  }

  const isSitemapIndex = /<\s*(?:[a-z0-9_-]+:)?sitemapindex\b/i.test(xml);
  const pageUrls: string[] = [];
  const childSitemaps: string[] = [];
  const seen = new Set<string>();

  for (const match of xml.matchAll(LOC_RE)) {
    const raw = (match[1] ?? match[2] ?? "").trim();
    if (!raw) continue;
    const decoded = decodeXmlEntities(raw);
    try {
      const parsed = new URL(decoded);
      parsed.hash = "";
      if (parsed.origin !== origin) continue;
      if (seen.has(parsed.href)) continue;
      seen.add(parsed.href);

      if (isSitemapIndex || isSitemapXmlUrl(parsed)) {
        if (childSitemaps.length < 10) childSitemaps.push(parsed.href);
      } else {
        pageUrls.push(parsed.href);
        if (pageUrls.length >= limit) break;
      }
    } catch {
      // skip malformed loc
    }
  }

  return { isSitemapIndex, pageUrls, childSitemaps };
}

export function extractSitemapUrls(
  xml: string | null,
  origin: string,
  limit = 50
): string[] {
  return parseSitemapXml(xml, origin, limit).pageUrls;
}
