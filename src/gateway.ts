import type { Config } from "./config";

const TIMEOUT_MS = 15_000;
/** Refresh a minute before expiry, and never keep a token past 50 minutes. */
const REFRESH_MARGIN_MS = 60_000;
const MAX_TOKEN_TTL_MS = 50 * 60_000;

interface CachedToken {
  key: string;
  token: string;
  expiresAt: number;
}

let cached: CachedToken | null = null;
let inflight: Promise<CachedToken> | null = null;

function cacheKey(g: Config["gateway"]): string {
  return `${g.issuer}\0${g.clientId}\0${g.audience}`;
}

/** Clear cached token (for tests or after a 401). */
export function resetGatewayToken(): void {
  cached = null;
}

async function fetchToken(
  g: Config["gateway"],
  fetchImpl: typeof fetch = fetch,
  now: () => number = Date.now,
): Promise<CachedToken> {
  const tokenUrl = new URL("/oauth/v2/token", g.issuer);
  const auth = Buffer.from(`${g.clientId}:${g.clientSecret}`).toString("base64");
  const body = new URLSearchParams({
    grant_type: "client_credentials",
    scope: `openid urn:zitadel:iam:org:project:id:${g.audience}:aud`,
  });
  const res = await fetchImpl(tokenUrl, {
    method: "POST",
    headers: {
      Authorization: `Basic ${auth}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    signal: AbortSignal.timeout(TIMEOUT_MS),
    body: body.toString(),
  });
  if (!res.ok) {
    throw new Error(`Token request failed: ${res.status} ${await res.text()}`);
  }
  const data = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!data.access_token) {
    throw new Error("Token response missing access_token");
  }
  const ttlMs = Math.min(
    Math.max(((data.expires_in ?? 3600) * 1000) - REFRESH_MARGIN_MS, 10_000),
    MAX_TOKEN_TTL_MS,
  );
  return {
    key: cacheKey(g),
    token: data.access_token,
    expiresAt: now() + ttlMs,
  };
}

/** Obtain a cached ZITADEL JWT access token for the gateway audience. */
export async function gatewayToken(
  config: Config,
  fetchImpl: typeof fetch = fetch,
  now: () => number = Date.now,
): Promise<string> {
  const key = cacheKey(config.gateway);
  if (cached && cached.key === key && cached.expiresAt > now()) {
    return cached.token;
  }
  inflight ??= fetchToken(config.gateway, fetchImpl, now)
    .then((next) => {
      cached = next;
      return next;
    })
    .finally(() => {
      inflight = null;
    });
  return (await inflight).token;
}

/** Authenticated request to the gateway API; retries once on 401 with a fresh token. */
export async function gatewayFetch(
  config: Config,
  path: string,
  init: RequestInit = {},
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  const url = new URL(path.replace(/^\/+/, ""), config.gateway.url);
  const run = async (): Promise<Response> => {
    const token = await gatewayToken(config, fetchImpl);
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${token}`);
    return fetchImpl(url, {
      ...init,
      headers,
      signal: init.signal ?? AbortSignal.timeout(TIMEOUT_MS),
    });
  };
  const res = await run();
  if (res.status === 401) {
    resetGatewayToken();
    return run();
  }
  return res;
}
