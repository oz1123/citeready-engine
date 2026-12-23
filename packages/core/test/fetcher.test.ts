import { describe, expect, it } from "vitest";
import { validatePublicUrl, normalizeUrlForDedup, SsrfError } from "../src/ssrf.js";
import { safeFetchText } from "../src/fetcher.js";

describe("validatePublicUrl (SSRF guard)", () => {
  it("accepts valid public http and https URLs", () => {
    expect(validatePublicUrl("https://example.com/pricing").href).toBe("https://example.com/pricing");
    expect(validatePublicUrl("http://docs.cloudflare.com").href).toBe("http://docs.cloudflare.com/");
  });

  it("rejects non-http schemes", () => {
    expect(() => validatePublicUrl("file:///etc/passwd")).toThrow(SsrfError);
    expect(() => validatePublicUrl("ftp://example.com/file")).toThrow(SsrfError);
    expect(() => validatePublicUrl("javascript:alert(1)")).toThrow(SsrfError);
  });

  it("rejects localhost, internal hostnames, and private/metadata IPv4 & IPv6 ranges", () => {
    const blocked = [
      "http://localhost:3000",
      "http://127.0.0.1/",
      "http://127.1.2.3/admin",
      "http://10.0.0.1/",
      "http://172.16.0.1/",
      "http://172.31.255.254/",
      "http://192.168.1.1/",
      "http://169.254.169.254/latest/meta-data/",
      "http://0.0.0.0/",
      "http://[::1]/",
      "http://[fc00::1]/",
      "http://[fd12:3456::1]/",
      "http://[fe80::1]/",
      "http://[::ffff:127.0.0.1]/",
      "http://api.internal/health",
      "http://printer.local/",
    ];
    for (const url of blocked) {
      expect(() => validatePublicUrl(url), `expected SSRF block for ${url}`).toThrow(SsrfError);
    }
  });

  it("allows public IP ranges outside private CIDR blocks", () => {
    expect(validatePublicUrl("http://172.32.0.1/").hostname).toBe("172.32.0.1");
    expect(validatePublicUrl("http://1.1.1.1/").hostname).toBe("1.1.1.1");
  });
});

describe("normalizeUrlForDedup", () => {
  it("strips fragments, lowercases host, and removes default ports", () => {
    expect(normalizeUrlForDedup("HTTPS://Example.COM:443/docs#section-2")).toBe("https://example.com/docs");
    expect(normalizeUrlForDedup("http://Example.com:80/a#top")).toBe("http://example.com/a");
  });
});

describe("safeFetchText", () => {
  it("blocks redirect hop pointing to cloud metadata or loopback IP (Review Focus #1)", async () => {
    const mockFetch: typeof fetch = async (input) => {
      const u = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (u === "https://public.example.com/start") {
        return new Response(null, {
          status: 302,
          headers: { location: "http://169.254.169.254/latest/meta-data/" },
        });
      }
      throw new Error(`Should never fetch ${u}`);
    };

    const res = await safeFetchText("https://public.example.com/start", {
      fetchImpl: mockFetch,
      maxBytes: 100_000,
      timeoutMs: 5000,
      maxRedirects: 2,
    });

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.errorCode).toBe("SSRF_BLOCKED");
    }
  });

  it("rejects after exceeding max redirect hops", async () => {
    let hop = 0;
    const mockFetch: typeof fetch = async () => {
      hop += 1;
      return new Response(null, {
        status: 302,
        headers: { location: `https://public.example.com/hop-${hop}` },
      });
    };

    const res = await safeFetchText("https://public.example.com/start", {
      fetchImpl: mockFetch,
      maxBytes: 100_000,
      timeoutMs: 5000,
      maxRedirects: 2,
    });

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.errorCode).toBe("TOO_MANY_REDIRECTS");
    }
  });

  it("rejects non-HTML content when requireHtml is true (Review Focus #2)", async () => {
    const mockFetch: typeof fetch = async () =>
      new Response("%PDF-1.7 binary", {
        status: 200,
        headers: { "content-type": "application/pdf" },
      });

    const res = await safeFetchText("https://public.example.com/report.pdf", {
      fetchImpl: mockFetch,
      maxBytes: 100_000,
      timeoutMs: 5000,
      maxRedirects: 2,
      requireHtml: true,
    });

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.errorCode).toBe("NON_HTML_CONTENT");
    }
  });

  it("caps streaming response bytes without exhausting memory (Review Focus #2)", async () => {
    let chunksRead = 0;
    const chunk = new Uint8Array(1024).fill(65); // 1KB of 'A'
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        chunksRead += 1;
        if (chunksRead > 50) {
          controller.close();
          return;
        }
        controller.enqueue(chunk);
      },
    });

    const mockFetch: typeof fetch = async () =>
      new Response(stream, {
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8" },
      });

    const res = await safeFetchText("https://public.example.com/huge", {
      fetchImpl: mockFetch,
      maxBytes: 4096,
      timeoutMs: 5000,
      maxRedirects: 2,
      requireHtml: true,
    });

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.truncated).toBe(true);
      expect(res.text.length).toBeLessThanOrEqual(4096);
    }
    expect(chunksRead).toBeLessThan(15);
  });
});
