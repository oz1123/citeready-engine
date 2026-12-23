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

const ROBOTS_META_NAMES = new Set([
  "robots",
  "googlebot",
  "gptbot",
  "oai-searchbot",
  "claudebot",
  "claude-searchbot",
  "perplexitybot",
  "google-extended",
  "applebot-extended",
  "ccbot",
]);

const RAW_TEXT_TAGS = new Set(["script", "style", "noscript", "svg"]);
const SPA_ROOT_IDS = new Set(["root", "app", "__next", "__nuxt"]);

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
  if (!input.includes("&")) return input;
  return input.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, (full, body: string) => {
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

function countWords(text: string): number {
  let count = 0;
  let inWord = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text.charCodeAt(i);
    const isSpace = ch === 32 || ch === 9 || ch === 10 || ch === 13 || ch === 160;
    if (!isSpace && !inWord) {
      count += 1;
      inWord = true;
    } else if (isSpace) {
      inWord = false;
    }
  }
  return count;
}

function normalizeSpace(s: string): string {
  return decodeEntities(s).replace(/\s+/g, " ").trim();
}

function parseTagAttributes(html: string, start: number, end: number): Record<string, string> {
  const attrs: Record<string, string> = {};
  let i = start;
  while (i < end) {
    while (i < end && /\s/.test(html[i]!)) i += 1;
    if (i >= end || html[i] === "/") break;

    const nameStart = i;
    while (i < end && !/[\s=/>]/.test(html[i]!)) i += 1;
    const name = html.slice(nameStart, i).toLowerCase();
    if (!name) {
      i += 1;
      continue;
    }

    while (i < end && /\s/.test(html[i]!)) i += 1;
    let value = "";
    if (i < end && html[i] === "=") {
      i += 1;
      while (i < end && /\s/.test(html[i]!)) i += 1;
      if (i < end && (html[i] === '"' || html[i] === "'")) {
        const quote = html[i]!;
        i += 1;
        const valStart = i;
        while (i < end && html[i] !== quote) i += 1;
        value = decodeEntities(html.slice(valStart, i));
        if (i < end && html[i] === quote) i += 1;
      } else {
        const valStart = i;
        while (i < end && !/[\s>]/.test(html[i]!)) i += 1;
        value = decodeEntities(html.slice(valStart, i));
      }
    }
    attrs[name] = value;
  }
  return attrs;
}

/**
 * Find closing `>` of a tag respecting quoted attributes containing `>`.
 * Strictly O(tag length), never backtracks.
 */
function findTagEnd(html: string, start: number): number {
  const len = html.length;
  let quote: string | null = null;
  for (let i = start; i < len; i += 1) {
    const ch = html[i]!;
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === ">") {
      return i;
    }
  }
  return -1;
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

/**
 * Single-pass O(n) linear HTML scanner.
 * Immune to quadratic ReDoS on unclosed comments/tags, ignores markup inside
 * <script>/<style>/<noscript>/<svg>, and respects quoted attributes containing `>`.
 */
export function analyzeHtml(
  html: string,
  pageUrl: string,
  headers: Record<string, string>
): HtmlAnalysis {
  const len = html.length;
  const lowerHtml = html.toLowerCase();

  let pageOrigin = "";
  try {
    pageOrigin = new URL(pageUrl).origin;
  } catch {
    pageOrigin = "";
  }

  let title = "";
  let metaDescription = "";
  let lang: string | null = null;
  let canonical: string | null = null;
  let ogTitle: string | null = null;
  let ogDescription: string | null = null;
  const robotsDirectives: string[] = [];
  const jsonLdScripts: string[] = [];

  const h1List: string[] = [];
  const h2Headings: string[] = [];
  const h3Headings: string[] = [];
  const internalLinks: InternalLink[] = [];
  const seenLinks = new Set<string>();
  let listOrRowCount = 0;
  let hasSpaRoot = false;
  let leadParagraphWords = 0;
  let visibleWordCount = 0;

  let seenBodyTag = false;
  let inBody = false;
  let inHead = false;
  let inTitle = false;
  let titleBuf = "";

  let activeHeadingTag: "h1" | "h2" | "h3" | null = null;
  let headingBuf = "";
  let inParagraph = false;
  let paragraphBuf = "";
  let activeLinkHref: string | null = null;
  let linkBuf = "";

  let i = 0;
  while (i < len) {
    const lt = html.indexOf("<", i);
    const textChunk = lt === -1 ? html.slice(i) : html.slice(i, lt);

    if (textChunk) {
      if (inTitle) titleBuf += textChunk;
      if (inBody || !seenBodyTag) {
        if (activeHeadingTag) headingBuf += textChunk;
        if (inParagraph) paragraphBuf += textChunk;
        if (activeLinkHref !== null) linkBuf += textChunk;
        if (!inHead && !inTitle) {
          visibleWordCount += countWords(decodeEntities(textChunk));
        }
      }
    }

    if (lt === -1) break;

    // HTML comment <!-- ... -->
    if (html.startsWith("<!--", lt)) {
      const closeComment = html.indexOf("-->", lt + 4);
      if (closeComment === -1) break; // unclosed comment: stop cleanly in O(1)
      i = closeComment + 3;
      continue;
    }

    // Doctype / processing instruction <! ... > or <? ... >
    const nextCh = html[lt + 1];
    if (nextCh === "!" || nextCh === "?") {
      const gt = html.indexOf(">", lt + 2);
      if (gt === -1) break;
      i = gt + 1;
      continue;
    }

    const gt = findTagEnd(html, lt + 1);
    if (gt === -1) break; // unclosed tag: stop cleanly in O(1), no quadratic scan

    const isClosing = nextCh === "/";
    let nameStart = isClosing ? lt + 2 : lt + 1;
    while (nameStart < gt && /\s/.test(html[nameStart]!)) nameStart += 1;
    let nameEnd = nameStart;
    while (nameEnd < gt && !/[\s/>]/.test(html[nameEnd]!)) nameEnd += 1;
    const tagName = lowerHtml.slice(nameStart, nameEnd);

    if (!tagName) {
      i = gt + 1;
      continue;
    }

    // Raw-text elements: skip directly to matching </tagName> in one O(n) indexOf
    if (!isClosing && RAW_TEXT_TAGS.has(tagName)) {
      const attrs = tagName === "script" ? parseTagAttributes(html, nameEnd, gt) : {};
      const closeTag = `</${tagName}`;
      let closePos = lowerHtml.indexOf(closeTag, gt + 1);
      while (closePos !== -1) {
        const afterName = closePos + closeTag.length;
        const ch = lowerHtml[afterName];
        if (ch === ">" || ch === " " || ch === "\t" || ch === "\n" || ch === "\r" || ch === "/") {
          break;
        }
        closePos = lowerHtml.indexOf(closeTag, afterName);
      }

      if (closePos === -1) {
        // Unclosed raw-text element: consume remainder safely
        break;
      }

      if (tagName === "script") {
        const scriptType = (attrs["type"] ?? "").toLowerCase().split(";")[0]?.trim();
        if (scriptType === "application/ld+json") {
          jsonLdScripts.push(html.slice(gt + 1, closePos));
        }
      }

      const closeGt = html.indexOf(">", closePos + closeTag.length);
      i = closeGt === -1 ? len : closeGt + 1;
      continue;
    }

    if (!isClosing) {
      if (tagName === "head") {
        inHead = true;
      } else if (tagName === "body") {
        seenBodyTag = true;
        inHead = false;
        inBody = true;
      } else if (tagName === "html" && lang === null) {
        const attrs = parseTagAttributes(html, nameEnd, gt);
        lang = attrs["lang"]?.trim() || null;
      } else if (tagName === "title" && !title) {
        inTitle = true;
        titleBuf = "";
      } else if (tagName === "meta") {
        const attrs = parseTagAttributes(html, nameEnd, gt);
        const name = (attrs["name"] ?? "").toLowerCase().trim();
        const property = (attrs["property"] ?? "").toLowerCase().trim();
        const content = (attrs["content"] ?? "").trim();

        if (name === "description" && content && !metaDescription) metaDescription = content;
        if (property === "og:title" && content && !ogTitle) ogTitle = content;
        if (property === "og:description" && content && !ogDescription) ogDescription = content;
        if (ROBOTS_META_NAMES.has(name) && content) {
          robotsDirectives.push(content.toLowerCase());
        }
      } else if (tagName === "link" && canonical === null) {
        const attrs = parseTagAttributes(html, nameEnd, gt);
        const relTokens = (attrs["rel"] ?? "").toLowerCase().split(/\s+/);
        const href = attrs["href"]?.trim();
        if (
          relTokens.includes("canonical") &&
          href &&
          !/\s/.test(href) &&
          (href.startsWith("http://") || href.startsWith("https://") || href.startsWith("/"))
        ) {
          try {
            const resolved = new URL(href, pageUrl);
            if (resolved.protocol === "http:" || resolved.protocol === "https:") {
              canonical = resolved.href;
            }
          } catch {
            // ignore invalid canonical URL
          }
        }
      } else if (inBody || !seenBodyTag) {
        if (tagName === "app-root") {
          hasSpaRoot = true;
        } else if (tagName === "div" || tagName === "main" || tagName === "section") {
          const attrs = parseTagAttributes(html, nameEnd, gt);
          if (attrs["id"] && SPA_ROOT_IDS.has(attrs["id"])) {
            hasSpaRoot = true;
          }
        } else if (tagName === "h1" || tagName === "h2" || tagName === "h3") {
          activeHeadingTag = tagName;
          headingBuf = "";
        } else if (tagName === "p" && leadParagraphWords === 0) {
          inParagraph = true;
          paragraphBuf = "";
        } else if (tagName === "li" || tagName === "tr") {
          listOrRowCount += 1;
        } else if (tagName === "a" && internalLinks.length < 25) {
          const attrs = parseTagAttributes(html, nameEnd, gt);
          const href = attrs["href"]?.trim();
          if (href && !href.startsWith("#") && !href.startsWith("mailto:") && !href.startsWith("tel:")) {
            activeLinkHref = href;
            linkBuf = "";
          }
        }
      }
    } else {
      if (tagName === "head") {
        inHead = false;
      } else if (tagName === "body") {
        inBody = false;
      } else if (tagName === "title" && inTitle) {
        inTitle = false;
        title = normalizeSpace(titleBuf);
      } else if (tagName === activeHeadingTag) {
        const text = normalizeSpace(headingBuf);
        if (text) {
          if (tagName === "h1") h1List.push(text);
          else if (tagName === "h2" && h2Headings.length < 20) h2Headings.push(text);
          else if (tagName === "h3" && h3Headings.length < 20) h3Headings.push(text);
        }
        activeHeadingTag = null;
        headingBuf = "";
      } else if (tagName === "p" && inParagraph) {
        const words = countWords(normalizeSpace(paragraphBuf));
        if (words >= 10 && leadParagraphWords === 0) {
          leadParagraphWords = words;
        }
        inParagraph = false;
        paragraphBuf = "";
      } else if (tagName === "a" && activeLinkHref !== null) {
        try {
          const resolved = new URL(activeLinkHref, pageUrl);
          resolved.hash = "";
          if (
            (resolved.protocol === "http:" || resolved.protocol === "https:") &&
            pageOrigin &&
            resolved.origin === pageOrigin &&
            !seenLinks.has(resolved.href)
          ) {
            seenLinks.add(resolved.href);
            const text = normalizeSpace(linkBuf).slice(0, 80);
            internalLinks.push({ url: resolved.href, text: text || resolved.pathname });
          }
        } catch {
          // ignore invalid href
        }
        activeLinkHref = null;
        linkBuf = "";
      }
    }

    i = gt + 1;
  }

  const xRobotsTag = (headers["x-robots-tag"] ?? "").toLowerCase();
  if (xRobotsTag) robotsDirectives.push(xRobotsTag);
  const combinedDirectives = robotsDirectives.join(",");
  const hasNoIndex = /\b(?:noindex|none)\b/i.test(combinedDirectives);
  const hasNoAi = /\bnoai\b|\bnoimageai\b/i.test(combinedDirectives);

  const jsonLd = analyzeJsonLd(jsonLdScripts);
  const h1Count = h1List.length;
  const h1Text = h1List[0] ?? null;

  const questionHeadingCount = [...(h1Text ? [h1Text] : []), ...h2Headings, ...h3Headings].filter(
    (h) => h.includes("?") || /^(what|how|why|when|where|who|which|can|does|is|are)\b/i.test(h)
  ).length;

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
    isEmptySpaShell: hasSpaRoot && visibleWordCount < 50,
    h1Count,
    h1Text,
    h2Headings,
    h3Headings,
    leadParagraphWords,
    hasListsOrTables: listOrRowCount >= 2,
    questionHeadingCount,
    internalLinks,
    jsonLd,
  };
}
