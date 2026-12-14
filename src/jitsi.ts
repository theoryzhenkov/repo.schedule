import { createHmac, randomBytes } from "node:crypto";

// Call links on the self-hosted Jitsi. Its Prosody only lets token holders
// open a room, so each booking link carries a token signed with the key
// shared with tars (HS256). The token names no user: whoever opens the
// link, owner or guest, types their own name on the pre-join screen.

export interface JitsiConfig {
  url: string; // https://meet.example.com
  appId: string;
  secret: string;
}

const base64url = (data: string | Buffer) => Buffer.from(data).toString("base64url");

export function signToken(
  config: JitsiConfig,
  claims: Record<string, unknown>,
): string {
  const header = base64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload = base64url(JSON.stringify(claims));
  const signature = createHmac("sha256", config.secret)
    .update(`${header}.${payload}`)
    .digest("base64url");
  return `${header}.${payload}.${signature}`;
}

/** Unguessable room name; lower-case letters and digits only. */
export function newRoomName(): string {
  return randomBytes(12).toString("hex");
}

/**
 * Link to a room that opens from an hour before `start` until 12 hours
 * after `end`. Outside that window the token is refused and the visitor
 * joins as a guest who waits for the room to exist.
 */
export function meetingLink(
  config: JitsiConfig,
  room: string,
  start: Date,
  end: Date,
): string {
  const token = signToken(config, {
    iss: config.appId,
    aud: config.appId,
    sub: new URL(config.url).hostname,
    room,
    nbf: Math.floor(start.getTime() / 1000) - 3600,
    exp: Math.floor(end.getTime() / 1000) + 12 * 3600,
  });
  const url = new URL(room, config.url.endsWith("/") ? config.url : `${config.url}/`);
  url.searchParams.set("jwt", token);
  return url.toString();
}
