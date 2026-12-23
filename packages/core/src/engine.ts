import { safeFetchText } from "./fetcher.js";
import { generateFixKit } from "./fixkit.js";
import { analyzeHtml } from "./parsers/html.js";
import { isValidLlmsContentType, parseLlmsTxt } from "./parsers/llms.js";
import { evaluateRobotsTxt } from "./parsers/robots.js";
import { parseSitemapXml } from "./parsers/sitemap.js";
import { scoreAudit } from "./scoring.js";
import { InvalidUrlError, normalizeUrlForDedup, SsrfError, validatePublicUrl } from "./ssrf.js";
import type {
  AuditOptions,
  AuditResult,
  AuditSignals,
  BatchAuditResult,
  OriginArtifacts,
  SubrequestBudget,
} from "./types.js";

const ORIGIN_MAX_BYTES = 256_000;

export async function fetchOriginArtifacts(
  origin: string,
  options: AuditOptions = {},
  originCache?: Map<string, OriginArtifacts>
): Promise<OriginArtifacts> {
  const cached = originCache?.get(origin);
  if (cached) return cached;

  const timeoutMs = options.timeoutMs ?? 5000;
  const fetchImpl = options.fetchImpl;
  const subrequestBudget = options.subrequestBudget;
  const sitemapLimit = Math.max(1, Math.min(500, options.sitemapLimit ?? 50));

  // Auxiliary origin files use maxRedirects: 1 to keep subrequests tight on Cloudflare Workers
  const [robotsRes, llmsRes, llmsFullHeadRes] = await Promise.all([
    safeFetchText(`${origin}/robots.txt`, {
      timeoutMs,
      maxBytes: ORIGIN_MAX_BYTES,
      maxRedirects: 1,
      fetchImpl,
      subrequestBudget,
    }),
    safeFetchText(`${origin}/llms.txt`, {
      timeoutMs,
      maxBytes: ORIGIN_MAX_BYTES,
      maxRedirects: 1,
      fetchImpl,
      subrequestBudget,
    }),
    safeFetchText(`${origin}/llms-full.txt`, {
      timeoutMs,
      maxBytes: 16_384,
      maxRedirects: 1,
      method: "HEAD",
      fetchImpl,
      subrequestBudget,
    }),
  ]);

  let hasLlmsFull = false;
  if (llmsFullHeadRes.ok && llmsFullHeadRes.status === 200) {
    hasLlmsFull = isValidLlmsContentType(llmsFullHeadRes.contentType);
  } else if (!llmsFullHeadRes.ok && llmsFullHeadRes.httpStatus === 405) {
    // Fallback to bounded GET when server disallows HEAD
    const llmsFullGetRes = await safeFetchText(`${origin}/llms-full.txt`, {
      timeoutMs,
      maxBytes: 1024,
      maxRedirects: 1,
      method: "GET",
      fetchImpl,
      subrequestBudget,
    });
    hasLlmsFull =
      llmsFullGetRes.ok &&
      llmsFullGetRes.status === 200 &&
      isValidLlmsContentType(llmsFullGetRes.contentType, llmsFullGetRes.text);
  }

  const robotsTxt = robotsRes.ok && robotsRes.status === 200 ? robotsRes.text : null;
  const preliminaryRobots = evaluateRobotsTxt(robotsTxt, "/");

  // Restrict sitemap fetches to same-origin (prevents cross-origin GET amplification) with fallback to /sitemap.xml
  const sitemapCandidates: string[] = [];
  for (const sm of preliminaryRobots.sitemaps) {
    try {
      if (new URL(sm).origin === origin && !sitemapCandidates.includes(sm)) {
        sitemapCandidates.push(sm);
      }
    } catch {
      // ignore invalid sitemap URL
    }
  }
  const defaultSitemap = `${origin}/sitemap.xml`;
  if (!sitemapCandidates.includes(defaultSitemap)) {
    sitemapCandidates.push(defaultSitemap);
  }

  let sitemapUrls: string[] = [];
  let sitemapFound = false;

  for (const candidate of sitemapCandidates.slice(0, 2)) {
    const sitemapRes = await safeFetchText(candidate, {
      timeoutMs,
      maxBytes: ORIGIN_MAX_BYTES,
      maxRedirects: 1,
      fetchImpl,
      subrequestBudget,
    });
    if (!sitemapRes.ok || sitemapRes.status !== 200) continue;

    const parsed = parseSitemapXml(sitemapRes.text, origin, sitemapLimit);
    if (parsed.pageUrls.length > 0) {
      sitemapUrls = parsed.pageUrls;
      sitemapFound = true;
      break;
    }
    if (parsed.isSitemapIndex && parsed.childSitemaps.length > 0) {
      sitemapFound = true;
      // Expand first child same-origin sitemap cleanly within budget
      const childRes = await safeFetchText(parsed.childSitemaps[0]!, {
        timeoutMs,
        maxBytes: ORIGIN_MAX_BYTES,
        maxRedirects: 1,
        fetchImpl,
        subrequestBudget,
      });
      if (childRes.ok && childRes.status === 200) {
        const childParsed = parseSitemapXml(childRes.text, origin, sitemapLimit);
        sitemapUrls = childParsed.pageUrls;
      }
      break;
    }
  }

  const llmsOk200 = llmsRes.ok && llmsRes.status === 200;
  const artifacts: OriginArtifacts = {
    origin,
    robotsTxt,
    robotsFound: robotsRes.ok && robotsRes.status === 200,
    llmsTxt: llmsOk200 ? llmsRes.text : null,
    llmsContentType: llmsOk200 ? llmsRes.contentType : null,
    llmsFound: llmsOk200,
    hasLlmsFull,
    sitemapUrls,
    sitemapFound,
  };

  originCache?.set(origin, artifacts);
  return artifacts;
}

export async function auditUrl(
  rawUrl: string,
  options: AuditOptions = {},
  originCache?: Map<string, OriginArtifacts>
): Promise<AuditResult> {
  const auditedAt = new Date().toISOString();
  const timeoutMs = options.timeoutMs ?? 5000;
  const maxHtmlBytes = options.maxHtmlBytes ?? 1_500_000;
  const includeFixes = options.includeFixes ?? true;
  const subrequestBudget: SubrequestBudget | undefined =
    options.subrequestBudget ??
    (options.maxSubrequests ? { used: 0, limit: options.maxSubrequests } : undefined);

  let validated: URL;
  try {
    validated = validatePublicUrl(rawUrl);
  } catch (err) {
    return {
      status: "error",
      url: rawUrl,
      auditedAt,
      errorCode: err instanceof SsrfError ? "SSRF_BLOCKED" : "INVALID_URL",
      errorMessage: err instanceof Error ? err.message : String(err),
    };
  }

  const pageRes = await safeFetchText(validated.href, {
    timeoutMs,
    maxBytes: maxHtmlBytes,
    maxRedirects: 2,
    requireHtml: true,
    fetchImpl: options.fetchImpl,
    subrequestBudget,
  });

  if (!pageRes.ok) {
    return {
      status: "error",
      url: rawUrl,
      auditedAt,
      errorCode: pageRes.errorCode,
      errorMessage: pageRes.errorMessage,
      httpStatus: pageRes.httpStatus,
    };
  }

  const finalParsed = new URL(pageRes.finalUrl);
  const origin = finalParsed.origin;
  const artifacts = await fetchOriginArtifacts(
    origin,
    { ...options, subrequestBudget },
    originCache
  );

  // Include query string for RFC 9309 robots.txt path matching
  const robotsTargetPath = (finalParsed.pathname || "/") + finalParsed.search;
  const robots = evaluateRobotsTxt(artifacts.robotsTxt, robotsTargetPath);
  const llms = parseLlmsTxt(artifacts.llmsTxt, artifacts.llmsContentType, artifacts.hasLlmsFull);
  const html = analyzeHtml(pageRes.text, pageRes.finalUrl, pageRes.headers);

  const signals: AuditSignals = {
    url: rawUrl,
    finalUrl: pageRes.finalUrl,
    origin,
    robots,
    llms,
    html,
    sitemapUrls: artifacts.sitemapUrls,
    sitemapFound: artifacts.sitemapFound,
  };

  const score = scoreAudit(signals);
  const fixKit = includeFixes ? generateFixKit(signals, score) : undefined;

  return {
    status: "ok",
    url: rawUrl,
    finalUrl: pageRes.finalUrl,
    origin,
    auditedAt,
    score: score.totalScore,
    grade: score.grade,
    pillars: score.pillars,
    aiBotMatrix: robots.bots,
    findings: score.findings,
    priorityFixes: score.priorityFixes,
    ...(fixKit ? { fixKit } : {}),
    meta: {
      title: html.title,
      visibleWordCount: html.visibleWordCount,
      truncatedHtml: pageRes.truncated,
      sitemapUrlCount: artifacts.sitemapUrls.length,
    },
  };
}

export async function auditBatch(
  rawUrls: string[],
  options: AuditOptions = {}
): Promise<BatchAuditResult> {
  const seen = new Set<string>();
  const uniqueUrls: string[] = [];
  let deduplicatedCount = 0;

  for (const raw of rawUrls) {
    let key = raw.trim();
    try {
      key = normalizeUrlForDedup(raw);
    } catch {
      // keep raw string so auditUrl returns structured INVALID_URL error
    }
    if (seen.has(key)) {
      deduplicatedCount += 1;
      continue;
    }
    seen.add(key);
    uniqueUrls.push(raw);
  }

  const subrequestBudget: SubrequestBudget | undefined =
    options.subrequestBudget ??
    (options.maxSubrequests ? { used: 0, limit: options.maxSubrequests } : undefined);

  const originCache = new Map<string, OriginArtifacts>();
  const results: AuditResult[] = [];

  for (const url of uniqueUrls) {
    const res = await auditUrl(url, { ...options, subrequestBudget }, originCache);
    results.push(res);
  }

  const succeededCount = results.filter((r) => r.status === "ok").length;
  return {
    results,
    deduplicatedCount,
    succeededCount,
    failedCount: results.length - succeededCount,
  };
}

export { InvalidUrlError, SsrfError };
