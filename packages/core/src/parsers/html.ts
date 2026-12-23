import type { HtmlAnalysis, InternalLink, JsonLdAnalysis } from "../types.js";

const IDENTITY_TYPES = new Set(["Organization", "WebSite", "Person", "Corporation", "LocalBusiness"]);
const CITABLE_TYPES = new Set([
  "FAQPage",
  "Article",
  "BlogPosting",
  "NewsArticle",
  "TechArticle",
  "Product",
  "SoftwareApplication",
  "WebApplication",
  "HowTo",
  "Dataset",
]);

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "–",
  mdash: "—",
  copy: "©",
  reg: "®",
  trade: "™",
};

function decodeEntities(input: string): string {
  return input.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (full, body: string) => {
    const lower = body.toLowerCase();
    if (lower.startsWith("#x")) {
      const cp = parseInt(lower.slice(2), 16);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : full;
    }
    if (lower.startsWith("#")) {
      const cp = parseInt(lower.slice(1), 10);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : full;
    }
    return NAMED_ENTITIES[lower] ?? full;
  });
}

function stripTags(html: string): string {
  return decodeEntities(html.replace(/<[^>]*>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

function parseAttributes(tagOpen: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRe = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  // Skip tag name at start
  const rest = tagOpen.replace(/^<[a-zA-Z0-9:-]+/, "");
  for (const m of rest.matchAll(attrRe)) {
    const key = m[1]?.toLowerCase();
    if (!key) continue;
    const val = m[2] ?? m[3] ?? m[4] ?? "";
    attrs[key] = decodeEntities(val);
  }
  return attrs;
}

function extractTagTexts(html: string, tag: string): string[] {
  const re = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, "gi");
  const out: string[] = [];
  for (const m of html.matchAll(re)) {
    const text = stripTags(m[1] ?? "");
    if (text) out.push(text);
  }
  return out;
}

function countWords(text: string): number {
  const cleaned = text.replace(/\s+/g, " ").trim();
  if (!cleaned) return 0;
  return cleaned.split(" ").filter(Boolean).length;
}

function collectTypes(node: unknown, out: Set<string>): void {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const item of node) collectTypes(item, out);
    return;
  }
  const obj = node as Record<string, unknown>;
  const t = obj["@type"];
  if (typeof t === "string") {
    out.add(t);
  } else if (Array.isArray(t)) {
    for (const item of t) {
      if (typeof item === "string") out.add(item);
    }
  }
  if (Array.isArray(obj["@graph"])) {
    collectTypes(obj["@graph"], out);
  }
}

function hasCompleteIdentityNode(node: unknown): boolean {
  if (!node || typeof node !== "object") return false;
  if (Array.isArray(node)) return node.some(hasCompleteIdentityNode);
  const obj = node as Record<string, unknown>;
  if (Array.isArray(obj["@graph"]) && hasCompleteIdentityNode(obj["@graph"])) {
    return true;
  }
  const t = obj["@type"];
  const types = typeof t === "string" ? [t] : Array.isArray(t) ? t : [];
  const isIdentity = types.some((x) => typeof x === "string" && IDENTITY_TYPES.has(x));
  if (!isIdentity) return false;
  const hasNameAndUrl = Boolean(obj["name"]) && Boolean(obj["url"]);
  const hasSameAs = Array.isArray(obj["sameAs"]) ? obj["sameAs"].length > 0 : Boolean(obj["sameAs"]);
  return hasNameAndUrl || hasSameAs;
}

function analyzeJsonLd(scripts: string[]): JsonLdAnalysis {
  const validBlocks: Record<string, unknown>[] = [];
  let parseErrors = 0;
  let hasSchemaOrgContext = false;
  const typeSet = new Set<string>();
  let hasCompleteIdentity = false;

  for (const raw of scripts) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    try {
      const parsed: unknown = JSON.parse(trimmed);
      const items = Array.isArray(parsed) ? parsed : [parsed];
      for (const item of items) {
        if (item && typeof item === "object" && !Array.isArray(item)) {
          const rec = item as Record<string, unknown>;
          validBlocks.push(rec);
          const ctx = rec["@context"];
          if (
            (typeof ctx === "string" && ctx.toLowerCase().includes("schema.org")) ||
            (Array.isArray(ctx) &&
              ctx.some((c) => typeof c === "string" && c.toLowerCase().includes("schema.org")))
          ) {
            hasSchemaOrgContext = true;
          }
          collectTypes(rec, typeSet);
          if (hasCompleteIdentityNode(rec)) {
            hasCompleteIdentity = true;
          }
        }
      }
    } catch {
      parseErrors += 1;
    }
  }

  const types = [...typeSet];
  return {
    validBlocks,
    parseErrors,
    hasSchemaOrgContext,
    types,
    hasIdentityType: types.some((t) => IDENTITY_TYPES.has(t)),
    hasCitableType: types.some((t) => CITABLE_TYPES.has(t)),
    hasCompleteIdentity,
  };
}

export function analyzeHtml(
  html: string,
  pageUrl: string,
  headers: Record<string, string>
): HtmlAnalysis {
  // Remove HTML comments first so commented-out scripts/tags are ignored
  const noComments = html.replace(/<!--[\s\S]*?-->/g, "");

  // Extract JSON-LD scripts before stripping <script> blocks
  const jsonLdScripts: string[] = [];
  const scriptRe = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  for (const m of noComments.matchAll(scriptRe)) {
    const attrs = parseAttributes(`<script ${m[1] ?? ""}>`);
    const type = (attrs["type"] ?? "").toLowerCase().split(";")[0]?.trim();
    if (type === "application/ld+json") {
      jsonLdScripts.push(m[2] ?? "");
    }
  }
  const jsonLd = analyzeJsonLd(jsonLdScripts);

  const titleMatch = noComments.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch?.[1] ? stripTags(titleMatch[1]) : "";

  const htmlTagMatch = noComments.match(/<html\b[^>]*>/i);
  const lang = htmlTagMatch ? parseAttributes(htmlTagMatch[0])["lang"]?.trim() || null : null;

  let metaDescription = "";
  let ogTitle: string | null = null;
  let ogDescription: string | null = null;
  const robotsDirectives: string[] = [];

  for (const m of noComments.matchAll(/<meta\b[^>]*>/gi)) {
    const attrs = parseAttributes(m[0]);
    const name = (attrs["name"] ?? "").toLowerCase().trim();
    const property = (attrs["property"] ?? "").toLowerCase().trim();
    const content = (attrs["content"] ?? "").trim();

    if (name === "description" && content && !metaDescription) metaDescription = content;
    if (property === "og:title" && content && !ogTitle) ogTitle = content;
    if (property === "og:description" && content && !ogDescription) ogDescription = content;
    if (
      (name === "robots" || name === "googlebot" || name === "gptbot" || name === "claudebot") &&
      content
    ) {
      robotsDirectives.push(content.toLowerCase());
    }
  }

  const xRobotsTag = (headers["x-robots-tag"] ?? "").toLowerCase();
  if (xRobotsTag) robotsDirectives.push(xRobotsTag);
  const combinedDirectives = robotsDirectives.join(",");
  const hasNoIndex = /\bnoindex\b/i.test(combinedDirectives);
  const hasNoAi = /\bnoai\b|\bnoimageai\b/i.test(combinedDirectives);

  let canonical: string | null = null;
  for (const m of noComments.matchAll(/<link\b[^>]*>/gi)) {
    const attrs = parseAttributes(m[0]);
    const rel = (attrs["rel"] ?? "").toLowerCase().split(/\s+/);
    if (rel.includes("canonical") && attrs["href"]?.trim()) {
      canonical = attrs["href"].trim();
      break;
    }
  }

  // Isolate <body> if present and strip non-visible blocks
  const bodyMatch = noComments.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
  const rawBody = bodyMatch?.[1] ?? noComments;
  const cleanBody = rawBody
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, " ");

  const h1List = extractTagTexts(cleanBody, "h1");
  const h1Count = h1List.length;
  const h1Text = h1List[0] ?? null;
  const h2Headings = extractTagTexts(cleanBody, "h2").slice(0, 20);
  const h3Headings = extractTagTexts(cleanBody, "h3").slice(0, 20);

  const questionHeadingCount = [...(h1Text ? [h1Text] : []), ...h2Headings, ...h3Headings].filter(
    (h) => h.includes("?") || /^(what|how|why|when|where|who|which|can|does|is|are)\b/i.test(h)
  ).length;

  const listOrRowMatches = cleanBody.match(/<(?:li|tr)\b/gi) ?? [];
  const hasListsOrTables = listOrRowMatches.length >= 2;

  let pageOrigin = "";
  try {
    pageOrigin = new URL(pageUrl).origin;
  } catch {
    pageOrigin = "";
  }
  const seenLinks = new Set<string>();
  const internalLinks: InternalLink[] = [];
  for (const m of cleanBody.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const attrs = parseAttributes(`<a ${m[1] ?? ""}>`);
    const href = attrs["href"]?.trim();
    if (!href || href.startsWith("#") || href.startsWith("mailto:") || href.startsWith("tel:")) {
      continue;
    }
    try {
      const resolved = new URL(href, pageUrl);
      resolved.hash = "";
      if (pageOrigin && resolved.origin === pageOrigin && !seenLinks.has(resolved.href)) {
        seenLinks.add(resolved.href);
        const text = stripTags(m[2] ?? "").slice(0, 80);
        internalLinks.push({ url: resolved.href, text: text || resolved.pathname });
        if (internalLinks.length >= 25) break;
      }
    } catch {
      // ignore invalid href
    }
  }

  const visibleWordCount = countWords(stripTags(cleanBody));

  const paragraphs = extractTagTexts(cleanBody, "p")
    .map((t) => countWords(t))
    .filter((w) => w >= 10);
  const leadParagraphWords = paragraphs[0] ?? 0;

  const hasSpaRoot = /\bid\s*=\s*["'](?:root|app|__next|__nuxt)["']|<app-root\b/i.test(rawBody);
  const isEmptySpaShell = hasSpaRoot && visibleWordCount < 50;

  return {
    title,
    metaDescription,
    lang,
    canonical,
    ogTitle,
    ogDescription,
    hasNoIndex,
    hasNoAi,
    visibleWordCount,
    isEmptySpaShell,
    h1Count,
    h1Text,
    h2Headings,
    h3Headings,
    leadParagraphWords,
    hasListsOrTables,
    questionHeadingCount,
    internalLinks,
    jsonLd,
  };
}
