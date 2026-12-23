import { InvalidUrlError, SsrfError, validatePublicUrl } from "./ssrf.js";
import type { FetchErrorCode, SubrequestBudget } from "./types.js";

export interface SafeFetchOptions {
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  requireHtml?: boolean;
  method?: "GET" | "HEAD";
  fetchImpl?: typeof fetch;
  subrequestBudget?: SubrequestBudget;
}

export interface SafeFetchSuccess {
  ok: true;
  status: number;
  finalUrl: string;
  contentType: string;
  headers: Record<string, string>;
  text: string;
  truncated: boolean;
}

export interface SafeFetchFailure {
  ok: false;
  errorCode: FetchErrorCode;
  errorMessage: string;
  httpStatus?: number;
}

export type SafeFetchResult = SafeFetchSuccess | SafeFetchFailure;

const USER_AGENT = "CiteReadyBot/1.0 (+https://github.com/oz1123/citeready-engine)";

async function readBoundedText(
  response: Response,
  maxBytes: number
): Promise<{ text: string; truncated: boolean }> {
  if (!response.body) {
    const fallback = await response.text();
    if (fallback.length > maxBytes) {
      return { text: fallback.slice(0, maxBytes), truncated: true };
    }
    return { text: fallback, truncated: false };
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let truncated = false;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;

      const remaining = maxBytes - total;
      if (value.byteLength > remaining) {
        chunks.push(value.subarray(0, remaining));
        total += remaining;
        truncated = true;
        await reader.cancel();
        break;
      }

      chunks.push(value);
      total += value.byteLength;
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // ignore if already released/cancelled
    }
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }

  const text = new TextDecoder("utf-8", { fatal: false }).decode(merged);
  return { text, truncated };
}

function isHtmlContentType(ct: string): boolean {
  const lower = ct.toLowerCase().split(";")[0]?.trim() ?? "";
  return lower === "" || lower === "text/html" || lower === "application/xhtml+xml";
}

export async function safeFetchText(
  rawUrl: string,
  options: SafeFetchOptions = {}
): Promise<SafeFetchResult> {
  const timeoutMs = options.timeoutMs ?? 5000;
  const maxBytes = options.maxBytes ?? 1_500_000;
  const maxRedirects = options.maxRedirects ?? 2;
  const method = options.method ?? "GET";
  const fetchFn = options.fetchImpl ?? fetch;
  const budget = options.subrequestBudget;

  let currentUrl: URL;
  try {
    currentUrl = validatePublicUrl(rawUrl);
  } catch (err) {
    if (err instanceof SsrfError) {
      return { ok: false, errorCode: "SSRF_BLOCKED", errorMessage: err.message };
    }
    if (err instanceof InvalidUrlError) {
      return { ok: false, errorCode: "INVALID_URL", errorMessage: err.message };
    }
    return { ok: false, errorCode: "INVALID_URL", errorMessage: String(err) };
  }

  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    if (budget) {
      if (budget.used >= budget.limit) {
        return {
          ok: false,
          errorCode: "NETWORK_ERROR",
          errorMessage: `Subrequest budget exhausted (${budget.limit})`,
        };
      }
      budget.used += 1;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    let response: Response;
    try {
      response = await fetchFn(currentUrl.href, {
        method,
        redirect: "manual",
        signal: controller.signal,
        headers: {
          "user-agent": USER_AGENT,
          accept: options.requireHtml
            ? "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1"
            : "text/plain,text/markdown,application/xml,text/xml,*/*;q=0.5",
        },
      });
    } catch (err) {
      clearTimeout(timer);
      if (err instanceof SsrfError || (err instanceof Error && err.name === "SsrfError")) {
        return {
          ok: false,
          errorCode: "SSRF_BLOCKED",
          errorMessage: err.message,
        };
      }
      const isAbort =
        (err instanceof Error && err.name === "AbortError") ||
        String(err).toLowerCase().includes("abort");
      return {
        ok: false,
        errorCode: isAbort ? "TIMEOUT" : "NETWORK_ERROR",
        errorMessage: isAbort
          ? `Request timed out after ${timeoutMs}ms`
          : err instanceof Error
            ? err.message
            : "Network request failed",
      };
    }

    if (response.status >= 300 && response.status < 400) {
      clearTimeout(timer);
      try {
        await response.body?.cancel();
      } catch {
        // ignore
      }
      const location = response.headers.get("location");
      if (!location) {
        return {
          ok: false,
          errorCode: "HTTP_ERROR",
          errorMessage: `Redirect (${response.status}) without Location header`,
          httpStatus: response.status,
        };
      }
      if (hop >= maxRedirects) {
        return {
          ok: false,
          errorCode: "TOO_MANY_REDIRECTS",
          errorMessage: `Exceeded maximum redirect hops (${maxRedirects})`,
          httpStatus: response.status,
        };
      }
      try {
        const resolved = new URL(location, currentUrl.href);
        currentUrl = validatePublicUrl(resolved.href);
      } catch (err) {
        if (err instanceof SsrfError) {
          return { ok: false, errorCode: "SSRF_BLOCKED", errorMessage: err.message };
        }
        return {
          ok: false,
          errorCode: "INVALID_URL",
          errorMessage: `Invalid redirect location: ${location}`,
        };
      }
      continue;
    }

    const contentType = response.headers.get("content-type") ?? "";
    const headers: Record<string, string> = {};
    response.headers.forEach((value, key) => {
      headers[key.toLowerCase()] = value;
    });

    if (response.status >= 400) {
      clearTimeout(timer);
      try {
        await response.body?.cancel();
      } catch {
        // ignore
      }
      return {
        ok: false,
        errorCode: "HTTP_ERROR",
        errorMessage: `HTTP ${response.status} fetching ${currentUrl.href}`,
        httpStatus: response.status,
      };
    }

    if (options.requireHtml && !isHtmlContentType(contentType)) {
      clearTimeout(timer);
      try {
        await response.body?.cancel();
      } catch {
        // ignore
      }
      return {
        ok: false,
        errorCode: "NON_HTML_CONTENT",
        errorMessage: `Expected HTML content-type, received "${contentType}"`,
        httpStatus: response.status,
      };
    }

    try {
      const { text, truncated } =
        method === "HEAD" ? { text: "", truncated: false } : await readBoundedText(response, maxBytes);
      clearTimeout(timer);
      return {
        ok: true,
        status: response.status,
        finalUrl: currentUrl.href,
        contentType,
        headers,
        text,
        truncated,
      };
    } catch (err) {
      clearTimeout(timer);
      return {
        ok: false,
        errorCode: "NETWORK_ERROR",
        errorMessage: err instanceof Error ? err.message : "Failed reading response body",
      };
    }
  }

  return {
    ok: false,
    errorCode: "TOO_MANY_REDIRECTS",
    errorMessage: `Exceeded maximum redirect hops (${maxRedirects})`,
  };
}
