const LOC_RE = /<loc>\s*([^<\s]+)\s*<\/loc>/gi;

export function extractSitemapUrls(
  xml: string | null,
  origin: string,
  limit = 50
): string[] {
  if (!xml) return [];
  const results: string[] = [];
  const seen = new Set<string>();

  for (const match of xml.matchAll(LOC_RE)) {
    const raw = match[1]?.trim();
    if (!raw) continue;
    try {
      const parsed = new URL(raw);
      parsed.hash = "";
      if (parsed.origin !== origin) continue;
      if (!seen.has(parsed.href)) {
        seen.add(parsed.href);
        results.push(parsed.href);
        if (results.length >= limit) break;
      }
    } catch {
      // skip malformed loc
    }
  }

  return results;
}
