// The app's own state: one row per booking it mails the guest about, the
// messages still to send, and writes to the calendar whose outcome is not yet
// known. The calendar stays the truth for times; the row records what the
// guest was last told, so an edit made in the owner's calendar app shows up
// as a difference.
import { Database } from "bun:sqlite";
import type { Place } from "./place";
import type { Booking } from "./token";

/** Who emails the guest: this app (CLIENT) or Stalwart (SERVER). */
export type Agent = "CLIENT" | "SERVER";

export interface BookingRow {
  /** With the times the guest was last told. */
  booking: Booking;
  /** From the guest's browser; null if unknown. */
  guestPlace: Place | null;
  /** SEQUENCE the guest was last told. */
  sequence: number;
  status: "CONFIRMED" | "CANCELLED";
  agent: Agent;
}

export interface Change {
  kind: "booked" | "moved" | "cancelled";
  by: "guest" | "owner";
  /** The booking once the change is made. */
  after: BookingRow;
  previous?: { start: string; end: string };
}

export interface Mail {
  audience: "guest" | "owner";
  subject: string;
  text: string;
  html?: string;
  calendar?: { ics: string; method: "REQUEST" | "CANCEL" };
}

export interface OutboxRow {
  /** Also the Message-ID, so a repeated send is recognisable. */
  id: string;
  bookingId: string;
  mail: Mail;
  attempts: number;
  createdAt: number;
  /** Set once the message is in Sent, so a retry does not file it again. */
  emailId: string | null;
}

const RETENTION_MS = 30 * 86_400_000;

export class Store {
  private db: Database;

  constructor(path: string) {
    this.db = new Database(path, { create: true, strict: true });
    this.db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA busy_timeout = 5000;");
    const { user_version } = this.db.query("PRAGMA user_version").get() as { user_version: number };
    if (user_version > 1) throw new Error(`State file is from a newer version (${user_version})`);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS bookings (
        id TEXT PRIMARY KEY, room TEXT, end_ms INTEGER NOT NULL,
        status TEXT NOT NULL, data TEXT NOT NULL,
        misses INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS bookings_room ON bookings (room);
      CREATE TABLE IF NOT EXISTS intents (
        booking_id TEXT PRIMARY KEY, change TEXT NOT NULL, created_ms INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS outbox (
        id TEXT PRIMARY KEY, booking_id TEXT NOT NULL, audience TEXT NOT NULL,
        mail TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'pending',
        attempts INTEGER NOT NULL DEFAULT 0, next_ms INTEGER NOT NULL,
        created_ms INTEGER NOT NULL, email_id TEXT, error TEXT
      );
      CREATE INDEX IF NOT EXISTS outbox_due ON outbox (state, next_ms);
      PRAGMA user_version = 1;
    `);
  }

  close(): void {
    this.db.close();
  }

  /* ---- bookings ---- */

  get(id: string): BookingRow | null {
    const row = this.db.query("SELECT data FROM bookings WHERE id = ?").get(id) as { data: string } | null;
    return row && JSON.parse(row.data);
  }

  byRoom(room: string): BookingRow | null {
    const row = this.db.query("SELECT data FROM bookings WHERE room = ?").get(room) as { data: string } | null;
    return row && JSON.parse(row.data);
  }

  save(row: BookingRow): void {
    const b = row.booking;
    this.db
      .query(
        `INSERT INTO bookings (id, room, end_ms, status, data) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET room = excluded.room, end_ms = excluded.end_ms,
           status = excluded.status, data = excluded.data, misses = 0`,
      )
      .run(b.id, b.room ?? null, Date.parse(b.end), row.status, JSON.stringify(row));
  }

  /** Bookings an owner edit could still affect. */
  upcoming(now = Date.now()): BookingRow[] {
    const rows = this.db
      .query("SELECT data FROM bookings WHERE status = 'CONFIRMED' AND end_ms > ? ORDER BY end_ms")
      .all(now) as { data: string }[];
    return rows.map((r) => JSON.parse(r.data));
  }

  /** Count one more check in a row that did not find the guest's event. */
  miss(id: string): number {
    const row = this.db
      .query("UPDATE bookings SET misses = misses + 1 WHERE id = ? RETURNING misses")
      .get(id) as { misses: number } | null;
    return row?.misses ?? 0;
  }

  found(id: string): void {
    this.db.query("UPDATE bookings SET misses = 0 WHERE id = ? AND misses > 0").run(id);
  }

  /* ---- calendar writes in flight ---- */

  /** Record a change before writing it to the calendar. */
  begin(change: Change, now = Date.now()): void {
    this.db
      .query("INSERT OR REPLACE INTO intents (booking_id, change, created_ms) VALUES (?, ?, ?)")
      .run(change.after.booking.id, JSON.stringify(change), now);
  }

  hasIntent(id: string): boolean {
    return this.db.query("SELECT 1 FROM intents WHERE booking_id = ?").get(id) !== null;
  }

  staleIntents(olderThanMs: number, now = Date.now()): Change[] {
    const rows = this.db
      .query("SELECT change FROM intents WHERE created_ms <= ?")
      .all(now - olderThanMs) as { change: string }[];
    return rows.map((r) => JSON.parse(r.change));
  }

  /** The write never happened. */
  drop(id: string): void {
    this.db.query("DELETE FROM intents WHERE booking_id = ?").run(id);
  }

  /** The change is in the calendar: record it and queue its mail, together. */
  commit(change: Change, mails: Mail[], now = Date.now()): void {
    const id = change.after.booking.id;
    this.db.transaction(() => {
      this.save(change.after);
      this.drop(id);
      // Only the newest invitation matters to the guest.
      if (mails.some((m) => m.audience === "guest"))
        this.db
          .query("UPDATE outbox SET state = 'superseded' WHERE booking_id = ? AND audience = 'guest' AND state = 'pending'")
          .run(id);
      for (const m of mails) this.enqueue(id, m, now);
    })();
  }

  /* ---- outbox ---- */

  enqueue(bookingId: string, mail: Mail, now = Date.now()): void {
    this.db
      .query("INSERT INTO outbox (id, booking_id, audience, mail, next_ms, created_ms) VALUES (?, ?, ?, ?, ?, ?)")
      .run(crypto.randomUUID(), bookingId, mail.audience, JSON.stringify(mail), now, now);
  }

  due(now = Date.now(), limit = 20): OutboxRow[] {
    const rows = this.db
      .query("SELECT * FROM outbox WHERE state = 'pending' AND next_ms <= ? ORDER BY created_ms, rowid LIMIT ?")
      .all(now, limit) as any[];
    return rows.map((r) => ({
      id: r.id,
      bookingId: r.booking_id,
      mail: JSON.parse(r.mail),
      attempts: r.attempts,
      createdAt: r.created_ms,
      emailId: r.email_id,
    }));
  }

  /** False once a newer message has replaced it. */
  isPending(id: string): boolean {
    return this.db.query("SELECT 1 FROM outbox WHERE id = ? AND state = 'pending'").get(id) !== null;
  }

  imported(id: string, emailId: string): void {
    this.db.query("UPDATE outbox SET email_id = ? WHERE id = ?").run(emailId, id);
  }

  sent(id: string): void {
    this.db.query("UPDATE outbox SET state = 'sent', error = NULL WHERE id = ?").run(id);
  }

  /** Schedule the next attempt, or give up when `nextAt` is null. */
  failed(id: string, error: string, nextAt: number | null): void {
    this.db
      .query(
        "UPDATE outbox SET attempts = attempts + 1, error = ?, next_ms = COALESCE(?, next_ms), state = CASE WHEN ? IS NULL AND state = 'pending' THEN 'failed' ELSE state END WHERE id = ?",
      )
      .run(error.slice(0, 500), nextAt, nextAt, id);
  }

  /** Forget guests a month after their call. */
  prune(now = Date.now()): void {
    this.db.transaction(() => {
      this.db.query("DELETE FROM bookings WHERE end_ms < ?").run(now - RETENTION_MS);
      this.db
        .query("DELETE FROM outbox WHERE state != 'pending' AND created_ms < ? AND booking_id NOT IN (SELECT id FROM bookings)")
        .run(now - RETENTION_MS);
    })();
  }
}
