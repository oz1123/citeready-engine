export class SsrfError extends Error {
  readonly code = "SSRF_BLOCKED" as const;
  constructor(message: string) {
    super(message);
    this.name = "SsrfError";
  }
}

export class InvalidUrlError extends Error {
  readonly code = "INVALID_URL" as const;
  constructor(message: string) {
    super(message);
    this.name = "InvalidUrlError";
  }
}

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split(".");
  if (parts.length !== 4) return false;
  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a, b] = nums as [number, number, number, number];

  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a >= 224) return true; // multicast & reserved
  return false;
}

function isPrivateIpv6(rawHost: string): boolean {
  const host = rawHost.replace(/^\[|\]$/g, "").toLowerCase();
  if (host === "::1" || host === "::" || host === "0:0:0:0:0:0:0:1" || host === "0:0:0:0:0:0:0:0") {
    return true;
  }
  if (host.startsWith("fc") || host.startsWith("fd")) return true; // fc00::/7 unique local
  if (/^fe[89ab]/.test(host)) return true; // fe80::/10 link-local
  // IPv4-mapped IPv6 e.g. ::ffff:127.0.0.1 or ::ffff:7f00:1
  if (host.startsWith("::ffff:")) {
    const tail = host.slice(7);
    if (tail.includes(".")) {
      return isPrivateIpv4(tail);
    }
    // Hex form like 7f00:1 or a9fe:a9fe
    const hexParts = tail.split(":");
    if (hexParts.length === 2) {
      const hi = parseInt(hexParts[0]!, 16);
      const lo = parseInt(hexParts[1]!, 16);
      if (!Number.isNaN(hi) && !Number.isNaN(lo)) {
        const ipv4 = `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
        return isPrivateIpv4(ipv4);
      }
    }
  }
  return false;
}

const BLOCKED_HOST_SUFFIXES = [".localhost", ".local", ".internal", ".arpa", ".home.arpa"];

export function validatePublicUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new InvalidUrlError(`Invalid URL: ${rawUrl}`);
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new SsrfError(`Disallowed URL scheme: ${parsed.protocol}`);
  }

  if (parsed.username || parsed.password) {
    throw new SsrfError("Credentials in URL are not allowed");
  }

  const host = parsed.hostname.toLowerCase().replace(/\.$/, "");
  if (!host) {
    throw new InvalidUrlError("URL hostname is empty");
  }

  if (host === "localhost" || BLOCKED_HOST_SUFFIXES.some((s) => host.endsWith(s))) {
    throw new SsrfError(`Blocked internal hostname: ${host}`);
  }

  // Numeric/decimal IP obfuscation check (e.g. http://2130706433/)
  if (/^\d+$/.test(host) || /^0x[0-9a-f]+$/i.test(host)) {
    throw new SsrfError(`Blocked numeric IP hostname: ${host}`);
  }

  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) {
    if (isPrivateIpv4(host)) {
      throw new SsrfError(`Blocked private IPv4 address: ${host}`);
    }
    return parsed;
  }

  if (host.includes(":")) {
    if (isPrivateIpv6(host)) {
      throw new SsrfError(`Blocked private IPv6 address: ${host}`);
    }
    return parsed;
  }

  // Must contain a dot to avoid single-label internal Docker/k8s hostnames like "redis" or "metadata"
  if (!host.includes(".")) {
    throw new SsrfError(`Blocked single-label internal hostname: ${host}`);
  }

  return parsed;
}

export function normalizeUrlForDedup(rawUrl: string): string {
  const u = new URL(rawUrl.trim());
  u.hash = "";
  u.protocol = u.protocol.toLowerCase();
  u.hostname = u.hostname.toLowerCase();
  if ((u.protocol === "https:" && u.port === "443") || (u.protocol === "http:" && u.port === "80")) {
    u.port = "";
  }
  return u.href;
}
