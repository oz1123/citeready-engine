import http from "node:http";
import { fileURLToPath } from "node:url";
import type { AuditOptions } from "@citeready/core";
import { handleMcpJsonRpc, type JsonRpcRequest } from "../../../apps/worker/src/mcp.js";

export interface McpizeServerOptions {
  fetchImpl?: typeof fetch;
}

const MAX_BODY_BYTES = 128_000;

function readRequestBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on("data", (chunk: Buffer) => {
      total += chunk.byteLength;
      if (total > MAX_BODY_BYTES) {
        reject(new Error("Request body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf-8")));
    req.on("error", reject);
  });
}

export function createMcpizeServer(options: McpizeServerOptions = {}): http.Server {
  const auditOptions: AuditOptions = {
    fetchImpl: options.fetchImpl,
    timeoutMs: 5000,
    maxHtmlBytes: 1_500_000,
  };

  return http.createServer(async (req, res) => {
    const urlPath = (req.url ?? "/").split("?")[0];

    res.setHeader("access-control-allow-origin", "*");
    res.setHeader("access-control-allow-methods", "GET, POST, OPTIONS");
    res.setHeader("access-control-allow-headers", "Content-Type, Authorization");

    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }

    if (req.method === "GET" && urlPath === "/health") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ status: "ok", service: "citeready-mcpize", version: "1.0.0" }));
      return;
    }

    if (urlPath === "/mcp") {
      if (req.method === "GET") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            name: "citeready-geo-auditor",
            version: "1.0.0",
            transport: "streamable-http",
          })
        );
        return;
      }

      if (req.method === "POST") {
        try {
          const raw = await readRequestBody(req);
          const payload = JSON.parse(raw) as JsonRpcRequest;
          if (!payload || payload.jsonrpc !== "2.0" || typeof payload.method !== "string") {
            res.writeHead(400, { "content-type": "application/json" });
            res.end(
              JSON.stringify({
                jsonrpc: "2.0",
                id: null,
                error: { code: -32600, message: "Invalid JSON-RPC 2.0 request" },
              })
            );
            return;
          }
          const rpcRes = await handleMcpJsonRpc(payload, auditOptions);
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify(rpcRes));
          return;
        } catch (err) {
          res.writeHead(400, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              jsonrpc: "2.0",
              id: null,
              error: { code: -32700, message: err instanceof Error ? err.message : "Parse error" },
            })
          );
          return;
        }
      }
    }

    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "Not found" }));
  });
}

// Start server only when executed directly
const isMain =
  typeof process.argv[1] === "string" &&
  fileURLToPath(import.meta.url) === process.argv[1];

if (isMain) {
  const port = Number(process.env["PORT"] ?? 8080);
  const server = createMcpizeServer();
  server.listen(port, "0.0.0.0", () => {
    console.log(`CiteReady MCPize server listening on port ${port}`);
  });
}
