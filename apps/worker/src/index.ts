import { auditBatch, auditUrl, redactFixKitForDemo, type AuditOptions } from "@citeready/core";
import { isAuthorizedRequest, type AuthEnv } from "./auth.js";
import { handleMcpJsonRpc, type JsonRpcRequest } from "./mcp.js";
import { buildOpenApiSpec } from "./openapi.js";
import { BoundedRateLimiter } from "./ratelimit.js";
import { renderDemoHtml } from "./ui.js";

export interface WorkerEnv extends AuthEnv {}

export interface WorkerHandlerOptions {
  fetchImpl?: typeof fetch;
  demoMaxPerHour?: number;
}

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

async function parseJsonBody<T>(request: Request): Promise<T | null> {
  try {
    return (await request.json()) as T;
  } catch {
    return null;
  }
}

export function createWorkerHandler(options: WorkerHandlerOptions = {}) {
  const demoLimiter = new BoundedRateLimiter({
    maxRequests: options.demoMaxPerHour ?? 5,
    windowMs: 60 * 60 * 1000,
    maxKeys: 1000,
  });

  const auditDefaults: AuditOptions = {
    fetchImpl: options.fetchImpl,
    timeoutMs: 5000,
    maxHtmlBytes: 1_500_000,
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

        const body = await parseJsonBody<{ url?: unknown }>(request);
        if (!body || typeof body.url !== "string" || !body.url.trim()) {
          return jsonResponse({ status: "error", errorCode: "INVALID_REQUEST", errorMessage: "Missing 'url' string in JSON body." }, 400);
        }

        const result = await auditUrl(body.url, { ...auditDefaults, includeFixes: true });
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

        const body = await parseJsonBody<{ url?: unknown; includeFixes?: unknown }>(request);
        if (!body || typeof body.url !== "string" || !body.url.trim()) {
          return jsonResponse({ error: "Missing 'url' string in JSON body." }, 400);
        }

        const includeFixes = typeof body.includeFixes === "boolean" ? body.includeFixes : true;
        const result = await auditUrl(body.url, { ...auditDefaults, includeFixes });
        return jsonResponse(result, 200);
      }

      // Authenticated batch REST endpoint (max 5 URLs per Worker subrequest cap)
      if (request.method === "POST" && path === "/api/v1/batch") {
        const authorized = await isAuthorizedRequest(request, env, { allowRapidApi: true });
        if (!authorized) {
          return jsonResponse({ error: "Unauthorized. Provide a valid Bearer token or RapidAPI credentials." }, 401);
        }

        const body = await parseJsonBody<{ urls?: unknown; includeFixes?: unknown }>(request);
        if (!body || !Array.isArray(body.urls) || body.urls.length === 0) {
          return jsonResponse({ error: "Provide a non-empty 'urls' array." }, 400);
        }
        if (body.urls.length > 5) {
          return jsonResponse({ error: "Batch endpoint accepts a maximum of 5 URLs per request. Use the Apify Actor for bulk runs up to 500 URLs." }, 400);
        }
        if (!body.urls.every((u): u is string => typeof u === "string" && u.trim().length > 0)) {
          return jsonResponse({ error: "All entries in 'urls' must be non-empty strings." }, 400);
        }

        const includeFixes = typeof body.includeFixes === "boolean" ? body.includeFixes : true;
        const result = await auditBatch(body.urls, { ...auditDefaults, includeFixes });
        return jsonResponse(result, 200);
      }

      // Authenticated Streamable HTTP MCP endpoint
      if (path === "/mcp") {
        const authorized = await isAuthorizedRequest(request, env, { allowRapidApi: false });
        if (!authorized) {
          return jsonResponse({ error: "Unauthorized. Provide Authorization: Bearer <API_KEY>." }, 401);
        }

        if (request.method === "GET") {
          return jsonResponse({
            name: "citeready-geo-auditor",
            version: "1.0.0",
            transport: "streamable-http",
            endpoint: `${url.origin}/mcp`,
          });
        }

        if (request.method === "POST") {
          const payload = await parseJsonBody<JsonRpcRequest>(request);
          if (!payload || payload.jsonrpc !== "2.0" || typeof payload.method !== "string") {
            return jsonResponse(
              { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid JSON-RPC 2.0 request" } },
              400
            );
          }
          const rpcRes = await handleMcpJsonRpc(payload, auditDefaults);
          return jsonResponse(rpcRes, 200);
        }
      }

      return jsonResponse({ error: "Not found" }, 404);
    },

    async scheduled(_event: unknown, _env: WorkerEnv): Promise<void> {
      const benchmarks = ["https://cloudflare.com", "https://example.com"];
      const res = await auditBatch(benchmarks, { ...auditDefaults, includeFixes: true });
      console.log(
        JSON.stringify({
          event: "weekly_smoke_test",
          succeeded: res.succeededCount,
          failed: res.failedCount,
          scores: res.results.map((r) => (r.status === "ok" ? { url: r.url, score: r.score } : { url: r.url, error: r.errorCode })),
        })
      );
    },
  };
}

export default createWorkerHandler();
