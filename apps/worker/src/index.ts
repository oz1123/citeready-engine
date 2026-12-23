import { auditBatch, auditUrl, redactFixKitForDemo, type AuditOptions } from "@citeready/core";
import { isAuthorizedRequest, type AuthEnv } from "./auth.js";
import { handleMcpPayload } from "./mcp.js";
import { buildOpenApiSpec } from "./openapi.js";
import { BoundedRateLimiter } from "./ratelimit.js";
import { renderDemoHtml } from "./ui.js";

export interface WorkerEnv extends AuthEnv {}

export interface WorkerHandlerOptions {
  fetchImpl?: typeof fetch;
  demoMaxPerHour?: number;
}

const MAX_REQUEST_BODY_BYTES = 64 * 1024; // 64 KB cap for JSON API bodies
const WORKER_MAX_SUBREQUESTS = 44; // Safe headroom under CF Workers 50-subrequest free-tier limit

const CORS_HEADERS: Record<string, string> = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "Content-Type, Authorization, X-RapidAPI-Proxy-Secret, X-RapidAPI-Key, X-RapidAPI-Host",
};

function jsonResponse(body: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      ...CORS_HEADERS,
      ...extraHeaders,
    },
  });
}

async function parseBoundedJsonBody<T>(
  request: Request
): Promise<{ ok: true; data: T } | { ok: false; status: 400 | 413; error: string }> {
  const contentLengthHeader = request.headers.get("content-length");
  if (contentLengthHeader) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > MAX_REQUEST_BODY_BYTES) {
      return { ok: false, status: 413, error: `Request body exceeds ${MAX_REQUEST_BODY_BYTES} bytes.` };
    }
  }

  let rawText = "";
  if (request.body) {
    const reader = request.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        total += value.byteLength;
        if (total > MAX_REQUEST_BODY_BYTES) {
          await reader.cancel();
          return { ok: false, status: 413, error: `Request body exceeds ${MAX_REQUEST_BODY_BYTES} bytes.` };
        }
        chunks.push(value);
      }
    } finally {
      try {
        reader.releaseLock();
      } catch {
        // ignore
      }
    }
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) {
      merged.set(c, offset);
      offset += c.byteLength;
    }
    rawText = new TextDecoder("utf-8").decode(merged);
  } else {
    rawText = await request.text();
    if (rawText.length > MAX_REQUEST_BODY_BYTES) {
      return { ok: false, status: 413, error: `Request body exceeds ${MAX_REQUEST_BODY_BYTES} bytes.` };
    }
  }

  try {
    return { ok: true, data: JSON.parse(rawText) as T };
  } catch {
    return { ok: false, status: 400, error: "Invalid JSON request body." };
  }
}

export function createWorkerHandler(options: WorkerHandlerOptions = {}) {
  const demoLimiter = new BoundedRateLimiter({
    maxRequests: options.demoMaxPerHour ?? 5,
    windowMs: 60 * 60 * 1000,
    maxKeys: 1000,
  });

  const baseAuditDefaults: AuditOptions = {
    fetchImpl: options.fetchImpl,
    timeoutMs: 5000,
    maxHtmlBytes: 1_500_000,
    maxSubrequests: WORKER_MAX_SUBREQUESTS,
  };

  return {
    async fetch(request: Request, env: WorkerEnv): Promise<Response> {
      const url = new URL(request.url);
      const path = url.pathname;

      if (request.method === "OPTIONS") {
        return new Response(null, { status: 204, headers: CORS_HEADERS });
      }

      if (request.method === "GET" && path === "/") {
        return new Response(renderDemoHtml(), {
          status: 200,
          headers: {
            "content-type": "text/html; charset=utf-8",
            "x-content-type-options": "nosniff",
            "referrer-policy": "strict-origin-when-cross-origin",
          },
        });
      }

      if (request.method === "GET" && path === "/health") {
        return jsonResponse({
          status: "ok",
          service: "citeready",
          version: "1.0.0",
          timestamp: new Date().toISOString(),
        });
      }

      if (request.method === "GET" && path === "/openapi.json") {
        return jsonResponse(buildOpenApiSpec(url.origin));
      }

      // Public rate-limited demo with server-side Fix Kit redaction
      if (request.method === "POST" && path === "/api/demo/audit") {
        const ip =
          request.headers.get("cf-connecting-ip") ??
          request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
          "unknown";
        const limit = demoLimiter.check(ip);
        if (!limit.allowed) {
          return jsonResponse(
            {
              status: "error",
              errorCode: "RATE_LIMITED",
              errorMessage: "Demo rate limit exceeded (5 requests/hour per IP). Use Apify Store, MCPize, or RapidAPI for unlimited access.",
            },
            429,
            {
              "x-ratelimit-remaining": "0",
              "retry-after": String(Math.max(1, Math.ceil((limit.resetAtMs - Date.now()) / 1000))),
            }
          );
        }

        const parsed = await parseBoundedJsonBody<{ url?: unknown }>(request);
        if (!parsed.ok) {
          return jsonResponse(
            { status: "error", errorCode: "INVALID_REQUEST", errorMessage: parsed.error },
            parsed.status
          );
        }
        const body = parsed.data;
        if (!body || typeof body.url !== "string" || !body.url.trim()) {
          return jsonResponse(
            { status: "error", errorCode: "INVALID_REQUEST", errorMessage: "Missing 'url' string in JSON body." },
            400
          );
        }

        const result = await auditUrl(body.url, { ...baseAuditDefaults, includeFixes: true });
        if (result.status === "error") {
          return jsonResponse(result, 200, { "x-ratelimit-remaining": String(limit.remaining) });
        }

        const { fixKit, ...rest } = result;
        return jsonResponse(
          {
            ...rest,
            fixKit: fixKit ? redactFixKitForDemo(fixKit) : undefined,
          },
          200,
          { "x-ratelimit-remaining": String(limit.remaining) }
        );
      }

      // Authenticated single-URL REST endpoint
      if (request.method === "POST" && path === "/api/v1/audit") {
        const authorized = await isAuthorizedRequest(request, env, { allowRapidApi: true });
        if (!authorized) {
          return jsonResponse({ error: "Unauthorized. Provide a valid Bearer token or RapidAPI credentials." }, 401);
        }

        const parsed = await parseBoundedJsonBody<{ url?: unknown; includeFixes?: unknown }>(request);
        if (!parsed.ok) {
          return jsonResponse({ error: parsed.error }, parsed.status);
        }
        const body = parsed.data;
        if (!body || typeof body.url !== "string" || !body.url.trim()) {
          return jsonResponse({ error: "Missing 'url' string in JSON body." }, 400);
        }

        const includeFixes = typeof body.includeFixes === "boolean" ? body.includeFixes : true;
        const result = await auditUrl(body.url, { ...baseAuditDefaults, includeFixes });
        return jsonResponse(result, 200);
      }

      // Authenticated batch REST endpoint (max 5 URLs + 44-subrequest guard)
      if (request.method === "POST" && path === "/api/v1/batch") {
        const authorized = await isAuthorizedRequest(request, env, { allowRapidApi: true });
        if (!authorized) {
          return jsonResponse({ error: "Unauthorized. Provide a valid Bearer token or RapidAPI credentials." }, 401);
        }

        const parsed = await parseBoundedJsonBody<{ urls?: unknown; includeFixes?: unknown }>(request);
        if (!parsed.ok) {
          return jsonResponse({ error: parsed.error }, parsed.status);
        }
        const body = parsed.data;
        if (!body || !Array.isArray(body.urls) || body.urls.length === 0) {
          return jsonResponse({ error: "Provide a non-empty 'urls' array." }, 400);
        }
        if (body.urls.length > 5) {
          return jsonResponse(
            { error: "Batch endpoint accepts a maximum of 5 URLs per request. Use the Apify Actor for bulk runs up to 500 URLs." },
            400
          );
        }
        if (!body.urls.every((u): u is string => typeof u === "string" && u.trim().length > 0)) {
          return jsonResponse({ error: "All entries in 'urls' must be non-empty strings." }, 400);
        }

        const includeFixes = typeof body.includeFixes === "boolean" ? body.includeFixes : true;
        const result = await auditBatch(body.urls, { ...baseAuditDefaults, includeFixes });
        return jsonResponse(result, 200);
      }

      // Authenticated Streamable HTTP MCP endpoint
      if (path === "/mcp") {
        const authorized = await isAuthorizedRequest(request, env, { allowRapidApi: false });
        if (!authorized) {
          return jsonResponse({ error: "Unauthorized. Provide Authorization: Bearer <API_KEY>." }, 401);
        }

        if (request.method === "GET") {
          return new Response(null, {
            status: 405,
            headers: { ...CORS_HEADERS, allow: "POST, OPTIONS" },
          });
        }

        if (request.method === "POST") {
          const parsed = await parseBoundedJsonBody<unknown>(request);
          if (!parsed.ok) {
            return jsonResponse(
              { jsonrpc: "2.0", id: null, error: { code: -32700, message: parsed.error } },
              parsed.status
            );
          }
          const rpcOutcome = await handleMcpPayload(parsed.data, baseAuditDefaults);
          if (rpcOutcome.status === 202) {
            return new Response(null, { status: 202, headers: CORS_HEADERS });
          }
          return jsonResponse(rpcOutcome.body, rpcOutcome.status);
        }
      }

      return jsonResponse({ error: "Not found" }, 404);
    },

    async scheduled(_event: unknown, _env: WorkerEnv): Promise<void> {
      const benchmarks = [
        "https://cloudflare.com",
        "https://stripe.com",
        "https://supabase.com",
        "https://example.com",
        "https://wikipedia.org",
      ];
      const res = await auditBatch(benchmarks, { ...baseAuditDefaults, includeFixes: true });
      const summary = res.results.map((r) => {
        if (r.status !== "ok") return { url: r.url, error: r.errorCode };
        const ldMatch = r.fixKit?.jsonLdSnippet.match(
          /<script type="application\/ld\+json">\s*([\s\S]*?)\s*<\/script>/
        );
        const validJsonLd = Boolean(ldMatch?.[1] && JSON.parse(ldMatch[1]));
        if (r.score < 0 || r.score > 100 || !validJsonLd) {
          throw new Error(`Smoke test invariant failed for ${r.url}: score=${r.score}, validJsonLd=${validJsonLd}`);
        }
        return { url: r.url, score: r.score, grade: r.grade };
      });
      console.log(JSON.stringify({ event: "weekly_smoke_test", succeeded: res.succeededCount, failed: res.failedCount, summary }));
      if (res.failedCount > 0) {
        throw new Error(`Weekly smoke test failed for ${res.failedCount}/${benchmarks.length} benchmark sites`);
      }
    },
  };
}

export default createWorkerHandler();
