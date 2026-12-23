import { auditUrl, type AuditOptions } from "@citeready/core";

export interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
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

export async function handleMcpJsonRpc(
  payload: JsonRpcRequest,
  auditOptions: AuditOptions = {}
): Promise<Record<string, unknown>> {
  const id = payload.id ?? null;

  if (payload.method === "initialize") {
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

  if (payload.method === "notifications/initialized" || payload.method === "ping") {
    return { jsonrpc: "2.0", id, result: {} };
  }

  if (payload.method === "tools/list") {
    return {
      jsonrpc: "2.0",
      id,
      result: { tools: MCP_TOOLS },
    };
  }

  if (payload.method === "tools/call") {
    const params = payload.params ?? {};
    const toolName = typeof params["name"] === "string" ? params["name"] : "";
    const args = (params["arguments"] as Record<string, unknown> | undefined) ?? {};
    const url = typeof args["url"] === "string" ? args["url"].trim() : "";

    if (!url) {
      return {
        jsonrpc: "2.0",
        id,
        result: {
          isError: true,
          content: [{ type: "text", text: JSON.stringify({ error: "Missing required argument: url" }) }],
        },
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

    if (toolName === "generate_geo_fix_kit") {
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
      error: { code: -32601, message: `Unknown tool: ${toolName}` },
    };
  }

  return {
    jsonrpc: "2.0",
    id,
    error: { code: -32601, message: `Method not found: ${payload.method}` },
  };
}
