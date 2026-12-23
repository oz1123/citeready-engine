const encoder = new TextEncoder();

export async function timingSafeEqualStrings(a: string, b: string): Promise<boolean> {
  if (!a || !b) return false;
  const [hashA, hashB] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(a)),
    crypto.subtle.digest("SHA-256", encoder.encode(b)),
  ]);
  const bytesA = new Uint8Array(hashA);
  const bytesB = new Uint8Array(hashB);
  if (bytesA.length !== bytesB.length) return false;
  let diff = 0;
  for (let i = 0; i < bytesA.length; i += 1) {
    diff |= bytesA[i]! ^ bytesB[i]!;
  }
  return diff === 0;
}

export interface AuthEnv {
  INTERNAL_API_KEY?: string;
  RAPIDAPI_PROXY_SECRET?: string;
}

export async function isAuthorizedRequest(
  request: Request,
  env: AuthEnv,
  options: { allowRapidApi?: boolean } = {}
): Promise<boolean> {
  const allowRapidApi = options.allowRapidApi ?? true;

  const authHeader = request.headers.get("authorization") ?? "";
  if (authHeader.toLowerCase().startsWith("bearer ") && env.INTERNAL_API_KEY) {
    const token = authHeader.slice(7).trim();
    if (await timingSafeEqualStrings(token, env.INTERNAL_API_KEY)) {
      return true;
    }
  }

  if (allowRapidApi && env.RAPIDAPI_PROXY_SECRET) {
    const proxySecret = request.headers.get("x-rapidapi-proxy-secret")?.trim() ?? "";
    if (proxySecret && (await timingSafeEqualStrings(proxySecret, env.RAPIDAPI_PROXY_SECRET))) {
      return true;
    }
  }

  return false;
}
