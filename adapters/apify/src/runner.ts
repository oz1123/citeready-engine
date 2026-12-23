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

export interface ApifyChargeResult {
  chargedCount?: number;
  eventChargeLimitReached?: boolean;
}

export interface ApifyRunnerDeps {
  fetchImpl?: typeof fetch;
  pushData: (item: AuditResult) => Promise<void>;
  charge: (event: ApifyChargeEvent) => Promise<ApifyChargeResult | void>;
}

export interface ApifyRunSummary {
  totalProcessed: number;
  succeededCount: number;
  failedCount: number;
  fixKitsGenerated: number;
  chargeLimitReached: boolean;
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
    sitemapLimit: maxUrls,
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
  let totalProcessed = 0;
  let succeededCount = 0;
  let failedCount = 0;
  let fixKitsGenerated = 0;
  let chargeLimitReached = false;

  for (const targetUrl of queue) {
    const preResult = await auditUrl(
      targetUrl,
      { ...auditOpts, includeFixes: generateFixes },
      originCache
    );

    if (preResult.status === "error") {
      totalProcessed += 1;
      failedCount += 1;
      await deps.pushData(preResult);
      continue;
    }

    // Charge BEFORE pushing data; stop cleanly if user's charge budget is exhausted
    const auditCharge = (await deps.charge({ eventName: "url-audited", count: 1 })) ?? {};
    if (auditCharge.chargedCount === 0) {
      chargeLimitReached = true;
      break;
    }

    const domain = preResult.origin;
    const wantsFixKit = generateFixes && !billedFixKitDomains.has(domain) && Boolean(preResult.fixKit);
    let includeFixKitInOutput = false;

    if (wantsFixKit) {
      const fixCharge = (await deps.charge({ eventName: "fix-kit-generated", count: 1 })) ?? {};
      if (fixCharge.chargedCount !== 0) {
        billedFixKitDomains.add(domain);
        fixKitsGenerated += 1;
        includeFixKitInOutput = true;
      }
      if (fixCharge.eventChargeLimitReached) {
        chargeLimitReached = true;
      }
    }

    let outputItem: AuditResult = preResult;
    if (!includeFixKitInOutput && preResult.fixKit) {
      const { fixKit: _omitted, ...rest } = preResult;
      outputItem = rest;
    }

    totalProcessed += 1;
    succeededCount += 1;
    await deps.pushData(outputItem);

    if (auditCharge.eventChargeLimitReached || chargeLimitReached) {
      chargeLimitReached = true;
      break;
    }
  }

  return {
    totalProcessed,
    succeededCount,
    failedCount,
    fixKitsGenerated,
    chargeLimitReached,
  };
}
