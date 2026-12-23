import { lookup as dnsLookup } from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import { Readable } from "node:stream";
import { isPrivateIp, SsrfError, validatePublicUrl } from "@citeready/core";

export type LookupFn = (
  hostname: string,
  options: { all: true }
) => Promise<Array<{ address: string; family: number }>>;

export interface SafeNodeFetchOptions {
  lookupImpl?: LookupFn;
}

/**
 * Node.js fetch implementation with DNS-resolution SSRF protection and IP pinning.
 * Prevents DNS-based SSRF (e.g. 169.254.169.254.nip.io, localtest.me) and DNS rebinding
 * by resolving all A/AAAA records, rejecting if any address is private/reserved, and
 * pinning the verified IP on the underlying TCP/TLS socket while preserving TLS SNI.
 */
export function createSafeNodeFetch(opts: SafeNodeFetchOptions = {}): typeof fetch {
  const resolveHost: LookupFn =
    opts.lookupImpl ??
    (async (hostname) => {
      const records = await dnsLookup(hostname, { all: true, verbatim: true });
      return records.map((r) => ({ address: r.address, family: r.family }));
    });

  return async function safeNodeFetch(
    input: string | URL | Request,
    init?: RequestInit
  ): Promise<Response> {
    const rawUrl =
      typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const parsed = validatePublicUrl(rawUrl);
    const hostname = parsed.hostname.replace(/^\[|\]$/g, "");

    const records = await resolveHost(hostname, { all: true });
    if (!records || records.length === 0) {
      throw new Error(`DNS lookup returned no addresses for ${hostname}`);
    }

    for (const rec of records) {
      if (isPrivateIp(rec.address)) {
        throw new SsrfError(
          `Blocked DNS resolution for ${hostname} to private/reserved IP ${rec.address}`
        );
      }
    }

    const pinned = records[0]!;
    const isHttps = parsed.protocol === "https:";
    const mod = isHttps ? https : http;
    const method = (init?.method ?? "GET").toUpperCase();

    const outHeaders: Record<string, string> = {};
    if (init?.headers) {
      const h = new Headers(init.headers);
      h.forEach((value, key) => {
        outHeaders[key] = value;
      });
    }
    if (!outHeaders["host"]) {
      outHeaders["host"] = parsed.host;
    }

    return new Promise<Response>((resolve, reject) => {
      const req = mod.request(
        {
          protocol: parsed.protocol,
          hostname,
          port: parsed.port ? Number(parsed.port) : isHttps ? 443 : 80,
          path: parsed.pathname + parsed.search,
          method,
          headers: outHeaders,
          ...(isHttps ? { servername: hostname } : {}),
          // Pin the already-verified IP so DNS rebinding cannot swap it at connect time
          lookup: (_host, _lookupOpts, cb) => {
            cb(null, pinned.address, pinned.family);
          },
        },
        (res) => {
          const responseHeaders = new Headers();
          for (const [k, v] of Object.entries(res.headers)) {
            if (Array.isArray(v)) {
              for (const item of v) responseHeaders.append(k, item);
            } else if (v !== undefined) {
              responseHeaders.set(k, v);
            }
          }

          const status = res.statusCode ?? 502;
          const hasNoBody =
            method === "HEAD" || status === 204 || status === 304 || (status >= 300 && status < 400);

          if (hasNoBody) {
            res.resume();
            resolve(new Response(null, { status, headers: responseHeaders }));
            return;
          }

          const webStream = Readable.toWeb(res) as unknown as ReadableStream<Uint8Array>;
          resolve(new Response(webStream, { status, headers: responseHeaders }));
        }
      );

      const signal = init?.signal;
      if (signal) {
        if (signal.aborted) {
          req.destroy(new DOMException("The operation was aborted.", "AbortError"));
          reject(new DOMException("The operation was aborted.", "AbortError"));
          return;
        }
        const onAbort = () => {
          const err = new DOMException("The operation was aborted.", "AbortError");
          req.destroy(err);
          reject(err);
        };
        signal.addEventListener("abort", onAbort, { once: true });
        req.on("close", () => signal.removeEventListener("abort", onAbort));
      }

      req.on("error", reject);
      req.end();
    });
  };
}
