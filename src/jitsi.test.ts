import { expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { meetingLink, newRoomName, signToken } from "./jitsi";

const config = { url: "https://meet.example.com", appId: "app", secret: "s3cret" };

test("signToken produces an HS256 JWT that verifies with the shared key", () => {
  const token = signToken(config, { room: "r" });
  const [header, payload, signature] = token.split(".");
  expect(JSON.parse(Buffer.from(header, "base64url").toString())).toEqual({
    alg: "HS256",
    typ: "JWT",
  });
  expect(JSON.parse(Buffer.from(payload, "base64url").toString())).toEqual({ room: "r" });
  const expected = createHmac("sha256", "s3cret").update(`${header}.${payload}`).digest("base64url");
  expect(signature).toBe(expected);
});

test("meetingLink scopes the token to the room and the meeting window", () => {
  const start = new Date("2027-01-08T21:00:00Z");
  const end = new Date("2027-01-08T21:30:00Z");
  const link = new URL(meetingLink(config, "abc123", start, end));
  expect(link.origin + link.pathname).toBe("https://meet.example.com/abc123");
  const claims = JSON.parse(
    Buffer.from(link.searchParams.get("jwt")!.split(".")[1], "base64url").toString(),
  );
  expect(claims).toEqual({
    iss: "app",
    aud: "app",
    sub: "meet.example.com",
    room: "abc123",
    nbf: start.getTime() / 1000 - 3600,
    exp: end.getTime() / 1000 + 12 * 3600,
  });
});

test("newRoomName is 24 lower-case hex characters", () => {
  expect(newRoomName()).toMatch(/^[0-9a-f]{24}$/);
});
