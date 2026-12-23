import http from "node:http";
import { fileURLToPath } from "node:url";
import type { AuditOptions } from "@citeready/core";
import { handleMcpPayload } from "../../../apps/worker/src/mcp.js";
import { createSafeNodeFetch } from "../../shared/node-safe-fetch.js";

export interface McpizeServerOptions {
  fetchImpl?: typeof fetch;
}

const MAX_BODY_BYTES = 128_000;

class PayloadTooLargeError extends Error {
  constructor() {
    super(`Request body exceeds ${MAX_BODY_BYTES} bytes`);
    this.name = "PayloadTooLargeError";
  }
}

function readRequestBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let oversized = false;

    req.on("data", (chunk: Buffer) => {
      if (oversized) return;
      total += chunk.byteLength;
      if (total > MAX_BODY_BYTES) {
        oversized = true;
        chunks.length = 0;
        req.resume(); // Drain remaining bytes cleanly so 413 response is delivered without TCP reset
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (oversized) {
        reject(new PayloadTooLargeError());
        return;
      }
      resolve(Buffer.concat(chunks).toString("utf-8"));
    });
    req.on("error", reject);
  });
}

export function createMcpizeServer(options: McpizeServerOptions = {}): http.Server {
  const auditOptions: AuditOptions = {
    fetchImpl: options.fetchImpl ?? createSafeNodeFetch(),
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
        res.writeHead(405, { allow: "POST, OPTIONS" });
        res.end();
        return;
      }

      if (req.method === "POST") {
        let raw = "";
        try {
          raw = await readRequestBody(req);
        } catch (err) {
          if (err instanceof PayloadTooLargeError) {
            res.writeHead(413, { "content-type": "application/json" });
            res.end(
              JSON.stringify({
                jsonrpc: "2.0",
                id: null,
                error: { code: -32600, message: err.message },
              })
            );
            return;
          }
          res.writeHead(400, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              jsonrpc: "2.0",
              id: null,
              error: { code: -32700, message: err instanceof Error ? err.message : "Read error" },
            })
          );
          return;
        }

        let parsed: unknown;
        try {
          parsed = JSON.parse(raw);
        } catch {
          res.writeHead(400, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              jsonrpc: "2.0",
              id: null,
              error: { code: -32700, message: "Invalid JSON parse error" },
            })
          );
          return;
        }

        const outcome = await handleMcpPayload(parsed, auditOptions);
        if (outcome.status === 202) {
          res.writeHead(202);
          res.end();
          return;
        }
        res.writeHead(outcome.status, { "content-type": "application/json" });
        res.end(JSON.stringify(outcome.body));
        return;
      }
    }

    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "Not found" }));
  });
}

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
