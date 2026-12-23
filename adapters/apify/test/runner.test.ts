import { describe, expect, it } from "vitest";
import { runApifyAudit, type ApifyRunnerDeps } from "../src/runner.js";

function makeMockFetch(): typeof fetch {
  return async (input) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.includes("broken.example.com")) {
      return new Response("Internal Error", { status: 500 });
    }
    if (url.endsWith("/robots.txt")) {
      return new Response("User-agent: *\nAllow: /\n", {
        status: 200,
        headers: { "content-type": "text/plain" },
      });
    }
    if (url.endsWith("/llms.txt") || url.endsWith("/llms-full.txt")) {
      return new Response("Not Found", { status: 404 });
    }
    if (url.endsWith("/sitemap.xml")) {
      return new Response(
        `<?xml version="1.0"?><urlset>
          <url><loc>https://acme.example.com/</loc></url>
          <url><loc>https://acme.example.com/pricing</loc></url>
          <url><loc>https://acme.example.com/docs</loc></url>
          <url><loc>https://acme.example.com/blog</loc></url>
        </urlset>`,
        { status: 200, headers: { "content-type": "application/xml" } }
      );
    }
    return new Response(
      `<!doctype html><html lang="en"><head><title>Acme</title><meta name="description" content="Acme site"></head><body><h1>Acme</h1><p>${"hello ".repeat(60)}</p><h2>Pricing?</h2><p>${"text ".repeat(110)}</p><ul><li>A</li><li>B</li></ul></body></html>`,
      { status: 200, headers: { "content-type": "text/html" } }
    );
  };
}

describe("runApifyAudit (PPE billing & sitemap discovery)", () => {
  it("charges url-audited per succeeded URL, fix-kit-generated ONCE per unique domain, and 0 on failed URLs (Review Focus #5)", async () => {
    const pushed: unknown[] = [];
    const charges: Array<{ eventName: string; count: number }> = [];

    const deps: ApifyRunnerDeps = {
      fetchImpl: makeMockFetch(),
      pushData: async (item) => {
        pushed.push(item);
      },
      charge: async ({ eventName, count }) => {
        charges.push({ eventName, count });
      },
    };

    const summary = await runApifyAudit(
      {
        urls: [
          "https://acme.example.com/",
          "https://acme.example.com/pricing",
          "https://acme.example.com/pricing#annual",
          "https://acme.example.com/docs",
          "https://broken.example.com/down",
        ],
        generateFixes: true,
        discoverFromSitemap: false,
        maxUrls: 50,
      },
      deps
    );

    expect(summary.succeededCount).toBe(3);
    expect(summary.failedCount).toBe(1);
    expect(pushed).toHaveLength(4);

    const urlAuditedCount = charges
      .filter((c) => c.eventName === "url-audited")
      .reduce((acc, c) => acc + c.count, 0);
    const fixKitCount = charges
      .filter((c) => c.eventName === "fix-kit-generated")
      .reduce((acc, c) => acc + c.count, 0);

    expect(urlAuditedCount).toBe(3);
    expect(fixKitCount).toBe(1);
  });

  it("charges zero fix-kit-generated events when generateFixes is false", async () => {
    const charges: Array<{ eventName: string; count: number }> = [];
    const deps: ApifyRunnerDeps = {
      fetchImpl: makeMockFetch(),
      pushData: async () => {},
      charge: async ({ eventName, count }) => {
        charges.push({ eventName, count });
      },
    };

    await runApifyAudit(
      {
        urls: ["https://acme.example.com/"],
        generateFixes: false,
        discoverFromSitemap: false,
        maxUrls: 10,
      },
      deps
    );

    expect(charges).toEqual([{ eventName: "url-audited", count: 1 }]);
  });

  it("expands same-origin URLs from sitemap.xml up to maxUrls when discoverFromSitemap is true", async () => {
    const pushed: Array<{ url: string; status: string }> = [];
    const deps: ApifyRunnerDeps = {
      fetchImpl: makeMockFetch(),
      pushData: async (item) => {
        pushed.push(item as { url: string; status: string });
      },
      charge: async () => {},
    };

    const summary = await runApifyAudit(
      {
        urls: ["https://acme.example.com/"],
        generateFixes: true,
        discoverFromSitemap: true,
        maxUrls: 3,
      },
      deps
    );

    expect(summary.succeededCount).toBe(3);
    expect(pushed).toHaveLength(3);
  });
});
