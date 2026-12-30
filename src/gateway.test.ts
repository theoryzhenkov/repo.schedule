import { afterEach, describe, expect, test } from "bun:test";
import { gatewayFetch, gatewayToken, resetGatewayToken } from "./gateway";
import { config } from "./test-helpers";

afterEach(() => {
  resetGatewayToken();
});

describe("gateway auth", () => {
  test("caches ZITADEL client_credentials tokens with the gateway audience", async () => {
    let calls = 0;
    const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls++;
      expect(String(input)).toBe("https://id.test/oauth/v2/token");
      expect(init?.method).toBe("POST");
      const headers = new Headers(init?.headers);
      expect(headers.get("Authorization")).toBe(
        `Basic ${Buffer.from("schedule:secret").toString("base64")}`,
      );
      expect(String(init?.body)).toContain(
        "scope=openid+urn%3Azitadel%3Aiam%3Aorg%3Aproject%3Aid%3Agateway%3Aaud",
      );
      return new Response(
        JSON.stringify({ access_token: "tok-1", expires_in: 3600 }),
        { status: 200 },
      );
    }) as typeof fetch;

    expect(await gatewayToken(config, mockFetch, () => 1_000)).toBe("tok-1");
    expect(await gatewayToken(config, mockFetch, () => 2_000)).toBe("tok-1");
    expect(calls).toBe(1);
  });

  test("refreshes the token once on 401 from the gateway", async () => {
    let tokenCount = 0;
    let apiCount = 0;
    const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/oauth/v2/token")) {
        tokenCount++;
        return new Response(
          JSON.stringify({ access_token: `tok-${tokenCount}`, expires_in: 3600 }),
          { status: 200 },
        );
      }
      apiCount++;
      const auth = new Headers(init?.headers).get("Authorization");
      if (apiCount === 1) {
        expect(auth).toBe("Bearer tok-1");
        return new Response("expired", { status: 401 });
      }
      expect(auth).toBe("Bearer tok-2");
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as typeof fetch;

    const res = await gatewayFetch(config, "/v1/calendars", {}, mockFetch);
    expect(res.status).toBe(200);
    expect(tokenCount).toBe(2);
    expect(apiCount).toBe(2);
  });
});
