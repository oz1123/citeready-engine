import { safeFetchText } from "./fetcher.js";
import { generateFixKit } from "./fixkit.js";
import { analyzeHtml } from "./parsers/html.js";
import { parseLlmsTxt } from "./parsers/llms.js";
import { evaluateRobotsTxt } from "./parsers/robots.js";
import { extractSitemapUrls } from "./parsers/sitemap.js";
import { scoreAudit } from "./scoring.js";
import { InvalidUrlError, normalizeUrlForDedup, SsrfError, validatePublicUrl } from "./ssrf.js";
import type {
  AuditOptions,
  AuditResult,
  AuditSignals,
  BatchAuditResult,
  OriginArtifacts,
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

  const [robotsRes, llmsRes, llmsFullRes] = await Promise.all([
    safeFetchText(`${origin}/robots.txt`, {
      timeoutMs,
      maxBytes: ORIGIN_MAX_BYTES,
      maxRedirects: 2,
      fetchImpl,
    }),
    safeFetchText(`${origin}/llms.txt`, {
      timeoutMs,
      maxBytes: ORIGIN_MAX_BYTES,
      maxRedirects: 2,
      fetchImpl,
    }),
    safeFetchText(`${origin}/llms-full.txt`, {
      timeoutMs,
      maxBytes: 16_384,
      maxRedirects: 2,
      method: "HEAD",
      fetchImpl,
    }),
  ]);

  const robotsTxt = robotsRes.ok ? robotsRes.text : null;
  const preliminaryRobots = evaluateRobotsTxt(robotsTxt, "/");
  const sitemapTarget = preliminaryRobots.sitemaps[0] ?? `${origin}/sitemap.xml`;

  const sitemapRes = await safeFetchText(sitemapTarget, {
    timeoutMs,
    maxBytes: ORIGIN_MAX_BYTES,
    maxRedirects: 2,
    fetchImpl,
  });

  const sitemapUrls = sitemapRes.ok ? extractSitemapUrls(sitemapRes.text, origin, 50) : [];
  const artifacts: OriginArtifacts = {
    origin,
    robotsTxt,
    robotsFound: robotsRes.ok,
    llmsTxt: llmsRes.ok ? llmsRes.text : null,
    llmsContentType: llmsRes.ok ? llmsRes.contentType : null,
    llmsFound: llmsRes.ok,
    hasLlmsFull: llmsFullRes.ok && llmsFullRes.status >= 200 && llmsFullRes.status < 300,
    sitemapUrls,
    sitemapFound: sitemapRes.ok && sitemapUrls.length > 0,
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
  const artifacts = await fetchOriginArtifacts(origin, options, originCache);

  const robots = evaluateRobotsTxt(artifacts.robotsTxt, finalParsed.pathname || "/");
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

  const originCache = new Map<string, OriginArtifacts>();
  const results: AuditResult[] = [];

  for (const url of uniqueUrls) {
    const res = await auditUrl(url, options, originCache);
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
