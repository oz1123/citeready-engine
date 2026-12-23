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

export function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split(".");
  if (parts.length !== 4) return false;
  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a, b, c] = nums as [number, number, number, number];

  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24 IETF protocol
  if (a === 192 && b === 0 && c === 2) return true; // 192.0.2.0/24 TEST-NET-1
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmarking
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24 TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24 TEST-NET-3
  if (a >= 224) return true; // multicast & reserved
  return false;
}

function parseIpv6Groups(rawHost: string): Uint16Array | null {
  let host = rawHost.replace(/^\[|\]$/g, "").toLowerCase();
  // Strip zone index if present (e.g. fe80::1%eth0)
  const zoneIdx = host.indexOf("%");
  if (zoneIdx !== -1) host = host.slice(0, zoneIdx);

  // Convert trailing embedded dotted-IPv4 (e.g. ::ffff:127.0.0.1) into two hex groups
  const lastColon = host.lastIndexOf(":");
  if (lastColon !== -1 && host.slice(lastColon + 1).includes(".")) {
    const ipv4Str = host.slice(lastColon + 1);
    const parts = ipv4Str.split(".");
    if (parts.length !== 4) return null;
    const octets = parts.map((p) => Number(p));
    if (octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
    const hi = ((octets[0]! << 8) | octets[1]!).toString(16);
    const lo = ((octets[2]! << 8) | octets[3]!).toString(16);
    host = `${host.slice(0, lastColon)}:${hi}:${lo}`;
  }

  const halves = host.split("::");
  if (halves.length > 2) return null;

  const left = halves[0] ? halves[0].split(":").filter(Boolean) : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(":").filter(Boolean) : [];

  if (halves.length === 1 && left.length !== 8) return null;
  if (halves.length === 2 && left.length + right.length > 7) return null;

  const missing = halves.length === 2 ? 8 - (left.length + right.length) : 0;
  const full = [...left, ...Array<string>(missing).fill("0"), ...right];
  if (full.length !== 8) return null;

  const groups = new Uint16Array(8);
  for (let i = 0; i < 8; i += 1) {
    const s = full[i]!;
    if (!/^[0-9a-f]{1,4}$/.test(s)) return null;
    groups[i] = parseInt(s, 16);
  }
  return groups;
}

function groupsToIpv4(hi: number, lo: number): string {
  return `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
}

export function isPrivateIpv6(rawHost: string): boolean {
  const g = parseIpv6Groups(rawHost);
  if (!g) return true; // Fail closed on unparseable IPv6 literal

  const g0 = g[0]!;
  const g1 = g[1]!;
  const g2 = g[2]!;
  const g3 = g[3]!;
  const g4 = g[4]!;
  const g5 = g[5]!;
  const g6 = g[6]!;
  const g7 = g[7]!;

  // ::/128 (unspecified) and ::1/128 (loopback)
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0 && g6 === 0 && (g7 === 0 || g7 === 1)) {
    return true;
  }
  // ::/96 (deprecated IPv4-compatible IPv6)
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) {
    return true;
  }
  // ::ffff:0:0/96 (IPv4-mapped IPv6)
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff) {
    return isPrivateIpv4(groupsToIpv4(g6, g7));
  }
  // ::ffff:0:0:0/96 (IPv4-translated IPv6)
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0xffff && g5 === 0) {
    return isPrivateIpv4(groupsToIpv4(g6, g7));
  }
  // 64:ff9b::/96 and 64:ff9b:1::/48 (NAT64 well-known & local-use)
  if (g0 === 0x0064 && g1 === 0xff9b) {
    if (g2 === 0x0001) return true;
    if (g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) {
      return isPrivateIpv4(groupsToIpv4(g6, g7));
    }
  }
  // 2002::/16 (6to4 — embeds IPv4 in g1..g2)
  if (g0 === 0x2002) {
    return isPrivateIpv4(groupsToIpv4(g1, g2));
  }
  // fc00::/7 (Unique Local Addresses: 0xfc00..0xfdff)
  if ((g0 & 0xfe00) === 0xfc00) return true;
  // fe80::/10 (Link-Local: 0xfe80..0xfebf)
  if ((g0 & 0xffc0) === 0xfe80) return true;
  // fec0::/10 (Deprecated Site-Local)
  if ((g0 & 0xffc0) === 0xfec0) return true;
  // ff00::/8 (Multicast)
  if ((g0 & 0xff00) === 0xff00) return true;
  // 100::/64 (Discard-Only)
  if (g0 === 0x0100 && g1 === 0 && g2 === 0 && g3 === 0) return true;
  // 2001:db8::/32 (Documentation)
  if (g0 === 0x2001 && g1 === 0x0db8) return true;

  return false;
}

export function isPrivateIp(ip: string): boolean {
  if (ip.includes(":")) return isPrivateIpv6(ip);
  return isPrivateIpv4(ip);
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
