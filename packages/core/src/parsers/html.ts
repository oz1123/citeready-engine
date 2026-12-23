import { parse } from "node-html-parser";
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
  if (Array.isArray(obj["@graph"])) {
    if (hasCompleteIdentityNode(obj["@graph"])) return true;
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
            (Array.isArray(ctx) && ctx.some((c) => typeof c === "string" && c.toLowerCase().includes("schema.org")))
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
  const root = parse(html, {
    blockTextElements: {
      script: true,
      noscript: true,
      style: true,
    },
  });

  const title = root.querySelector("title")?.text.replace(/\s+/g, " ").trim() ?? "";
  const lang = root.querySelector("html")?.getAttribute("lang")?.trim() || null;

  const metaTags = root.querySelectorAll("meta");
  let metaDescription = "";
  let ogTitle: string | null = null;
  let ogDescription: string | null = null;
  const robotsDirectives: string[] = [];

  for (const meta of metaTags) {
    const name = (meta.getAttribute("name") ?? "").toLowerCase().trim();
    const property = (meta.getAttribute("property") ?? "").toLowerCase().trim();
    const content = (meta.getAttribute("content") ?? "").trim();

    if (name === "description" && content && !metaDescription) {
      metaDescription = content;
    }
    if (property === "og:title" && content && !ogTitle) {
      ogTitle = content;
    }
    if (property === "og:description" && content && !ogDescription) {
      ogDescription = content;
    }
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

  const canonical =
    root.querySelector('link[rel="canonical"]')?.getAttribute("href")?.trim() || null;

  const jsonLdScripts = root
    .querySelectorAll('script[type="application/ld+json"]')
    .map((el) => el.text);
  const jsonLd = analyzeJsonLd(jsonLdScripts);

  const h1Els = root.querySelectorAll("h1");
  const h1Count = h1Els.length;
  const h1Text = h1Els[0]?.text.replace(/\s+/g, " ").trim() || null;

  const h2Headings = root
    .querySelectorAll("h2")
    .map((el) => el.text.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .slice(0, 20);
  const h3Headings = root
    .querySelectorAll("h3")
    .map((el) => el.text.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .slice(0, 20);

  const questionHeadingCount = [...(h1Text ? [h1Text] : []), ...h2Headings, ...h3Headings].filter(
    (h) => h.includes("?") || /^(what|how|why|when|where|who|which|can|does|is|are)\b/i.test(h)
  ).length;

  const hasListsOrTables =
    root.querySelectorAll("ul li, ol li, table tr").length >= 2;

  // Extract internal links for Fix Kit generation
  let pageOrigin = "";
  try {
    pageOrigin = new URL(pageUrl).origin;
  } catch {
    pageOrigin = "";
  }
  const seenLinks = new Set<string>();
  const internalLinks: InternalLink[] = [];
  for (const a of root.querySelectorAll("a[href]")) {
    const href = a.getAttribute("href")?.trim();
    if (!href || href.startsWith("#") || href.startsWith("mailto:") || href.startsWith("tel:")) {
      continue;
    }
    try {
      const resolved = new URL(href, pageUrl);
      resolved.hash = "";
      if (pageOrigin && resolved.origin === pageOrigin && !seenLinks.has(resolved.href)) {
        seenLinks.add(resolved.href);
        const text = a.text.replace(/\s+/g, " ").trim().slice(0, 80);
        internalLinks.push({ url: resolved.href, text: text || resolved.pathname });
        if (internalLinks.length >= 25) break;
      }
    } catch {
      // ignore invalid href
    }
  }

  // Parse clean body copy without script/style/noscript/svg
  const body = root.querySelector("body") ?? root;
  const cleanBody = parse(body.innerHTML);
  for (const el of cleanBody.querySelectorAll("script, style, noscript, svg")) {
    el.remove();
  }
  const visibleText = cleanBody.text.replace(/\s+/g, " ").trim();
  const visibleWordCount = countWords(visibleText);

  // Lead paragraph: first substantial <p> (>= 10 words) near top
  const paragraphs = cleanBody
    .querySelectorAll("p")
    .map((p) => countWords(p.text))
    .filter((w) => w >= 10);
  const leadParagraphWords = paragraphs[0] ?? 0;

  // Empty SPA shell heuristic: standard SPA root container exists with very little visible text
  const spaRoot = root.querySelector("#root, #app, #__next, #__nuxt, app-root");
  const isEmptySpaShell = Boolean(spaRoot) && visibleWordCount < 50;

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
