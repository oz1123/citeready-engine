export function buildOpenApiSpec(baseUrl: string): Record<string, unknown> {
  return {
    openapi: "3.1.0",
    info: {
      title: "CiteReady — AI Search (GEO/AEO) Audit & Auto-Fix API",
      version: "1.0.0",
      description:
        "Deterministic 0-100 AI Search Visibility (GEO/AEO) auditor and Auto-Fix Kit generator. Checks 8 AI crawlers in robots.txt, /llms.txt, Schema.org JSON-LD, SSR content visibility, citability structure, and generates ready-to-deploy llms.txt, robots.txt patches, and JSON-LD snippets.",
    },
    servers: [{ url: baseUrl }],
    components: {
      securitySchemes: {
        BearerAuth: {
          type: "http",
          scheme: "bearer",
        },
        RapidApiProxySecret: {
          type: "apiKey",
          in: "header",
          name: "X-RapidAPI-Proxy-Secret",
        },
      },
    },
    security: [{ BearerAuth: [] }, { RapidApiProxySecret: [] }],
    paths: {
      "/health": {
        get: {
          summary: "Service health check",
          security: [],
          responses: {
            "200": {
              description: "Healthy service status",
            },
          },
        },
      },
      "/api/v1/audit": {
        post: {
          summary: "Audit a single URL for AI Search (GEO/AEO) readiness and generate an Auto-Fix Kit",
          operationId: "auditUrl",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["url"],
                  properties: {
                    url: {
                      type: "string",
                      format: "uri",
                      example: "https://cloudflare.com",
                    },
                    includeFixes: {
                      type: "boolean",
                      default: true,
                      description:
                        "Generate ready-to-deploy llms.txt, robots.txt patch, and Schema.org JSON-LD snippet.",
                    },
                  },
                },
              },
            },
          },
          responses: {
            "200": { description: "Audit result with 0-100 score, 6 pillars, AI bot matrix, findings, and optional Auto-Fix Kit" },
            "400": { description: "Invalid request payload" },
            "401": { description: "Missing or invalid API credentials" },
          },
        },
      },
      "/api/v1/batch": {
        post: {
          summary: "Audit up to 5 URLs with origin-level caching",
          operationId: "auditBatch",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["urls"],
                  properties: {
                    urls: {
                      type: "array",
                      minItems: 1,
                      maxItems: 5,
                      items: { type: "string", format: "uri" },
                      example: ["https://cloudflare.com", "https://stripe.com"],
                    },
                    includeFixes: {
                      type: "boolean",
                      default: true,
                    },
                  },
                },
              },
            },
          },
          responses: {
            "200": { description: "Batch audit results with deduplication count" },
            "400": { description: "Invalid payload or more than 5 URLs" },
            "401": { description: "Missing or invalid API credentials" },
          },
        },
      },
    },
  };
}
