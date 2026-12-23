import {
  auditUrl,
  fetchOriginArtifacts,
  normalizeUrlForDedup,
  validatePublicUrl,
  type AuditOptions,
  type AuditResult,
  type OriginArtifacts,
} from "@citeready/core";

export interface ApifyAuditInput {
  urls: string[];
  generateFixes?: boolean;
  discoverFromSitemap?: boolean;
  maxUrls?: number;
  timeoutMs?: number;
}

export interface ApifyChargeEvent {
  eventName: "url-audited" | "fix-kit-generated";
  count: number;
}

export interface ApifyRunnerDeps {
  fetchImpl?: typeof fetch;
  pushData: (item: AuditResult) => Promise<void>;
  charge: (event: ApifyChargeEvent) => Promise<void>;
}

export interface ApifyRunSummary {
  totalProcessed: number;
  succeededCount: number;
  failedCount: number;
  fixKitsGenerated: number;
}

export async function runApifyAudit(
  input: ApifyAuditInput,
  deps: ApifyRunnerDeps
): Promise<ApifyRunSummary> {
  const generateFixes = input.generateFixes ?? true;
  const discoverFromSitemap = input.discoverFromSitemap ?? false;
  const maxUrls = Math.max(1, Math.min(500, input.maxUrls ?? 100));
  const auditOpts: AuditOptions = {
    fetchImpl: deps.fetchImpl,
    timeoutMs: input.timeoutMs ?? 5000,
    maxHtmlBytes: 1_500_000,
  };

  const originCache = new Map<string, OriginArtifacts>();
  const seenUrls = new Set<string>();
  const queue: string[] = [];

  const enqueue = (raw: string) => {
    if (queue.length >= maxUrls) return;
    let key = raw.trim();
    if (!key) return;
    try {
      key = normalizeUrlForDedup(raw);
    } catch {
      // keep invalid raw string so auditUrl records structured error
    }
    if (!seenUrls.has(key)) {
      seenUrls.add(key);
      queue.push(raw.trim());
    }
  };

  for (const raw of input.urls ?? []) {
    enqueue(raw);
  }

  // Optional same-origin sitemap expansion up to maxUrls
  if (discoverFromSitemap && queue.length < maxUrls) {
    const seedOrigins = new Set<string>();
    for (const raw of [...queue]) {
      try {
        seedOrigins.add(validatePublicUrl(raw).origin);
      } catch {
        // skip invalid seeds
      }
    }
    for (const origin of seedOrigins) {
      if (queue.length >= maxUrls) break;
      const artifacts = await fetchOriginArtifacts(origin, auditOpts, originCache);
      for (const smUrl of artifacts.sitemapUrls) {
        if (queue.length >= maxUrls) break;
        enqueue(smUrl);
      }
    }
  }

  const billedFixKitDomains = new Set<string>();
  let succeededCount = 0;
  let failedCount = 0;
  let fixKitsGenerated = 0;

  for (const targetUrl of queue) {
    // Only generate and bill Fix Kit once per unique domain
    const preResult = await auditUrl(
      targetUrl,
      { ...auditOpts, includeFixes: generateFixes },
      originCache
    );

    if (preResult.status === "error") {
      failedCount += 1;
      await deps.pushData(preResult);
      continue;
    }

    succeededCount += 1;
    const domain = preResult.origin;
    const shouldIncludeAndBillFixKit = generateFixes && !billedFixKitDomains.has(domain);

    let outputItem: AuditResult = preResult;
    if (generateFixes && !shouldIncludeAndBillFixKit) {
      // Avoid duplicate domain-level Fix Kits and never double-charge
      const { fixKit: _omitted, ...rest } = preResult;
      outputItem = rest;
    }

    await deps.pushData(outputItem);
    await deps.charge({ eventName: "url-audited", count: 1 });

    if (shouldIncludeAndBillFixKit && preResult.fixKit) {
      billedFixKitDomains.add(domain);
      fixKitsGenerated += 1;
      await deps.charge({ eventName: "fix-kit-generated", count: 1 });
    }
  }

  return {
    totalProcessed: queue.length,
    succeededCount,
    failedCount,
    fixKitsGenerated,
  };
}
