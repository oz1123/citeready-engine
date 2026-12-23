import { auditUrl, type AuditOptions } from "@citeready/core";

export interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: unknown;
}

export const MCP_TOOLS = [
  {
    name: "audit_ai_visibility",
    description:
      "Audit any public website URL for AI Search Visibility (GEO/AEO readiness). Checks 8 AI crawlers in robots.txt (OAI-SearchBot, PerplexityBot, GPTBot, ClaudeBot, Claude-SearchBot, Google-Extended, Applebot-Extended, CCBot), /llms.txt compliance, Schema.org JSON-LD validity, SSR vs SPA visibility, citability structure, and canonical/sitemap discovery. Returns a deterministic 0-100 score, grade (A-F), prioritized findings, and optional ready-to-deploy Auto-Fix Kit.",
    inputSchema: {
      type: "object",
      required: ["url"],
      properties: {
        url: {
          type: "string",
          description: "Public http/https URL to audit (e.g. https://example.com)",
        },
        include_fixes: {
          type: "boolean",
          default: true,
          description: "When true, includes tailored copy-paste llms.txt, robots.txt patch, and JSON-LD snippet.",
        },
      },
    },
  },
  {
    name: "generate_geo_fix_kit",
    description:
      "Inspect a public website URL and return ready-to-deploy GEO/AEO remediation artifacts: a spec-compliant /llms.txt file built from the site's real navigation and sitemap, a minimal /robots.txt AI-crawler allow patch, a validated Schema.org JSON-LD snippet (Organization + WebSite + FAQPage when applicable), and the top 5 priority fixes sorted by score impact.",
    inputSchema: {
      type: "object",
      required: ["url"],
      properties: {
        url: {
          type: "string",
          description: "Public http/https URL to generate GEO/AEO fix artifacts for.",
        },
      },
    },
  },
];

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return Boolean(val) && typeof val === "object" && !Array.isArray(val);
}

/**
 * Handles a single JSON-RPC 2.0 MCP message.
 * Returns `null` for notifications (no `id` field) per JSON-RPC 2.0 §4.1 & MCP 2025-03-26.
 */
export async function handleMcpJsonRpc(
  rawPayload: unknown,
  auditOptions: AuditOptions = {}
): Promise<Record<string, unknown> | null> {
  if (!isPlainObject(rawPayload) || rawPayload["jsonrpc"] !== "2.0" || typeof rawPayload["method"] !== "string") {
    return {
      jsonrpc: "2.0",
      id: isPlainObject(rawPayload) && (typeof rawPayload["id"] === "string" || typeof rawPayload["id"] === "number")
        ? rawPayload["id"]
        : null,
      error: { code: -32600, message: "Invalid JSON-RPC 2.0 request" },
    };
  }

  const hasId = Object.prototype.hasOwnProperty.call(rawPayload, "id") && rawPayload["id"] !== undefined;
  const id = hasId ? (rawPayload["id"] as string | number | null) : null;
  const method = rawPayload["method"];

  // Notifications have no `id` and must NOT produce a response payload
  if (!hasId || method.startsWith("notifications/")) {
    return null;
  }

  if (method === "initialize") {
    return {
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: "2025-03-26",
        capabilities: {
          tools: {},
        },
        serverInfo: {
          name: "citeready-geo-auditor",
          version: "1.0.0",
        },
      },
    };
  }

  if (method === "ping") {
    return { jsonrpc: "2.0", id, result: {} };
  }

  if (method === "tools/list") {
    return {
      jsonrpc: "2.0",
      id,
      result: { tools: MCP_TOOLS },
    };
  }

  if (method === "tools/call") {
    const rawParams = rawPayload["params"];
    if (!isPlainObject(rawParams)) {
      return {
        jsonrpc: "2.0",
        id,
        error: { code: -32602, message: "Invalid params: expected object" },
      };
    }

    const toolName = typeof rawParams["name"] === "string" ? rawParams["name"] : "";
    const rawArgs = rawParams["arguments"];
    const args = isPlainObject(rawArgs) ? rawArgs : {};

    if (toolName !== "audit_ai_visibility" && toolName !== "generate_geo_fix_kit") {
      return {
        jsonrpc: "2.0",
        id,
        error: { code: -32602, message: `Unknown tool: ${toolName}` },
      };
    }

    const url = typeof args["url"] === "string" ? args["url"].trim() : "";
    if (!url) {
      return {
        jsonrpc: "2.0",
        id,
        error: { code: -32602, message: "Invalid params: missing required string argument 'url'" },
      };
    }

    if (toolName === "audit_ai_visibility") {
      const includeFixes = typeof args["include_fixes"] === "boolean" ? args["include_fixes"] : true;
      const result = await auditUrl(url, { ...auditOptions, includeFixes });
      return {
        jsonrpc: "2.0",
        id,
        result: {
          isError: result.status === "error",
          content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
        },
      };
    }

    const result = await auditUrl(url, { ...auditOptions, includeFixes: true });
    if (result.status === "error") {
      return {
        jsonrpc: "2.0",
        id,
        result: {
          isError: true,
          content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
        },
      };
    }
    return {
      jsonrpc: "2.0",
      id,
      result: {
        isError: false,
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                url: result.finalUrl,
                score: result.score,
                grade: result.grade,
                fixKit: result.fixKit,
              },
              null,
              2
            ),
          },
        ],
      },
    };
  }

  return {
    jsonrpc: "2.0",
    id,
    error: { code: -32601, message: `Method not found: ${method}` },
  };
}

/**
 * Handles both single JSON-RPC 2.0 requests and JSON-RPC 2.0 batch arrays.
 * Returns `null` when all items were notifications (caller responds HTTP 202 empty body).
 */
export async function handleMcpPayload(
  parsed: unknown,
  auditOptions: AuditOptions = {}
): Promise<{ status: 200 | 202 | 400; body: unknown }> {
  if (Array.isArray(parsed)) {
    if (parsed.length === 0) {
      return {
        status: 400,
        body: { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Empty JSON-RPC batch" } },
      };
    }
    const capped = parsed.slice(0, 10);
    const responses: Record<string, unknown>[] = [];
    for (const item of capped) {
      const res = await handleMcpJsonRpc(item, auditOptions);
      if (res !== null) responses.push(res);
    }
    if (responses.length === 0) return { status: 202, body: null };
    return { status: 200, body: responses };
  }

  const single = await handleMcpJsonRpc(parsed, auditOptions);
  if (single === null) return { status: 202, body: null };
  return { status: 200, body: single };
}
