import { describe, expect, test } from "bun:test";
import { signBookingToken, verifyBookingToken, type Booking } from "./token";

const booking: Booking = {
  id: "7c1f",
  name: "Ada Lovelace",
  email: "ada@example.com",
  notes: "Agenda: analytical engine",
  type: "intro",
  start: "2026-12-15T10:00:00.000Z",
  end: "2026-12-15T10:30:00.000Z",
  room: "abc123",
};
const now = new Date("2026-12-14T12:00:00Z");

describe("booking token", () => {
  test("round-trips the booking", () => {
    const token = signBookingToken("secret", booking);
    expect(token).toMatch(/^[\w-]+\.[\w-]+$/);
    expect(verifyBookingToken("secret", token, now)).toEqual(booking);
  });

  test("round-trips a booking without the optional fields", () => {
    const { notes, type, room, ...bare } = booking;
    const token = signBookingToken("secret", bare);
    expect(verifyBookingToken("secret", token, now)).toEqual(bare);
  });

  test("rejects a different secret", () => {
    const token = signBookingToken("secret", booking);
    expect(verifyBookingToken("other", token, now)).toBeNull();
  });

  test("rejects a tampered payload", () => {
    const [body, sig] = signBookingToken("secret", booking).split(".");
    const forged = JSON.parse(Buffer.from(body, "base64url").toString());
    forged.email = "mallory@example.com";
    const tampered = Buffer.from(JSON.stringify(forged)).toString("base64url");
    expect(verifyBookingToken("secret", `${tampered}.${sig}`, now)).toBeNull();
  });

  test("rejects a tampered or truncated signature", () => {
    const [body, sig] = signBookingToken("secret", booking).split(".");
    expect(verifyBookingToken("secret", `${body}.${sig.slice(0, -2)}AA`, now)).toBeNull();
    expect(verifyBookingToken("secret", `${body}.${sig.slice(1)}`, now)).toBeNull();
    expect(verifyBookingToken("secret", `${body}.`, now)).toBeNull();
  });

  test("rejects malformed tokens", () => {
    for (const t of ["", "x", "a.b.c", "..", "not base64.at all"])
      expect(verifyBookingToken("secret", t, now)).toBeNull();
  });

  test("expires when the booking ends", () => {
    const token = signBookingToken("secret", booking);
    expect(verifyBookingToken("secret", token, new Date("2026-12-15T10:29:59Z"))).toEqual(booking);
    expect(verifyBookingToken("secret", token, new Date("2026-12-15T10:30:00Z"))).toBeNull();
    expect(verifyBookingToken("secret", token, new Date("2027-01-01T00:00:00Z"))).toBeNull();
  });
});
