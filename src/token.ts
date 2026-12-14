import { createHmac, timingSafeEqual } from "node:crypto";

// Manage links carry the whole booking, because the app cannot read events
// back from the calendar. Token = base64url(JSON payload) "." base64url(HMAC-SHA256).
// The payload is signed, not encrypted: the guest may read it, and it is
// theirs anyway.

export interface Booking {
  /** Resource name and UID stem of the calendar event. */
  id: string;
  name: string;
  email: string;
  notes?: string;
  /** Meeting type slug; absent for an untyped booking. */
  type?: string;
  start: string; // ISO 8601
  end: string; // ISO 8601
  /** Jitsi room name, when the booking has a call link. */
  room?: string;
}

export interface TokenPayload extends Booking {
  /** Unix seconds; the booking's end. */
  exp: number;
}

const b64 = (data: string | Buffer) => Buffer.from(data).toString("base64url");

function mac(secret: string, body: string): Buffer {
  return createHmac("sha256", secret).update(body).digest();
}

export function signBookingToken(secret: string, booking: Booking): string {
  const payload: TokenPayload = {
    ...booking,
    exp: Math.floor(new Date(booking.end).getTime() / 1000),
  };
  const body = b64(JSON.stringify(payload));
  return `${body}.${b64(mac(secret, body))}`;
}

function isPayload(v: any): v is TokenPayload {
  const str = (x: unknown) => typeof x === "string" && x !== "";
  const opt = (x: unknown) => x === undefined || str(x);
  return (
    typeof v === "object" &&
    v !== null &&
    str(v.id) &&
    str(v.name) &&
    str(v.email) &&
    str(v.start) &&
    str(v.end) &&
    opt(v.notes) &&
    opt(v.type) &&
    opt(v.room) &&
    typeof v.exp === "number"
  );
}

/** The booking in a token, or null if it is malformed, forged or expired. */
export function verifyBookingToken(
  secret: string,
  token: string,
  now = new Date(),
): Booking | null {
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [body, signature] = parts;

  const given = Buffer.from(signature, "base64url");
  const expected = mac(secret, body);
  if (given.length !== expected.length || !timingSafeEqual(given, expected))
    return null;

  let payload: unknown;
  try {
    payload = JSON.parse(Buffer.from(body, "base64url").toString());
  } catch {
    return null;
  }
  if (!isPayload(payload) || payload.exp * 1000 <= now.getTime()) return null;

  const { exp: _exp, ...booking } = payload;
  return booking;
}
