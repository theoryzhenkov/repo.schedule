/**
 * One-time OAuth helper to obtain a Google refresh token.
 *
 * Usage:
 *   GOOGLE_CLIENT_ID=... GOOGLE_CLIENT_SECRET=... bun run scripts/get-token.ts
 *
 * 1. Opens a browser to Google's consent screen
 * 2. Listens on localhost:9999 for the OAuth callback
 * 3. Exchanges the code for tokens and prints the refresh token
 */

const clientId = process.env.GOOGLE_CLIENT_ID;
const clientSecret = process.env.GOOGLE_CLIENT_SECRET;

if (!clientId || !clientSecret) {
  console.error("Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET env vars");
  process.exit(1);
}

const REDIRECT_URI = "http://localhost:9999/callback";
const SCOPES = "https://www.googleapis.com/auth/calendar";

const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
authUrl.searchParams.set("client_id", clientId);
authUrl.searchParams.set("redirect_uri", REDIRECT_URI);
authUrl.searchParams.set("response_type", "code");
authUrl.searchParams.set("scope", SCOPES);
authUrl.searchParams.set("access_type", "offline");
authUrl.searchParams.set("prompt", "consent");

console.log("\nOpen this URL in your browser:\n");
console.log(authUrl.toString());
console.log("\nWaiting for callback on localhost:9999...\n");

const server = Bun.serve({
  port: 9999,
  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname !== "/callback") {
      return new Response("Not found", { status: 404 });
    }

    const code = url.searchParams.get("code");
    if (!code) {
      return new Response("Missing code parameter", { status: 400 });
    }

    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: clientId!,
        client_secret: clientSecret!,
        redirect_uri: REDIRECT_URI,
        grant_type: "authorization_code",
      }),
    });

    const tokens = (await tokenRes.json()) as {
      refresh_token?: string;
      access_token?: string;
      error?: string;
    };

    if (tokens.error) {
      console.error("Token exchange failed:", tokens);
      server.stop();
      return new Response(`Error: ${tokens.error}`, { status: 500 });
    }

    console.log("\n=== REFRESH TOKEN ===");
    console.log(tokens.refresh_token);
    console.log("=====================\n");
    console.log("Add this to your .env as GOOGLE_REFRESH_TOKEN");

    server.stop();
    return new Response(
      "<h1>Done!</h1><p>You can close this tab. Check the terminal for your refresh token.</p>",
      { headers: { "Content-Type": "text/html" } },
    );
  },
});
