import type { Config } from "./config";
import { gatewayFetch } from "./gateway";
import type { Mail } from "./store";

export interface GuestMessage {
  /** Outbox row ID; reused as the gateway Idempotency-Key across retries. */
  id: string;
  /** Booking event ID on the calendar, required by the gateway to mail attendees. */
  bookingId: string;
  to: { name: string; email: string };
  mail: Mail;
}

/** Send mail to a guest as the owner via the gateway. */
export async function sendGuestMail(
  config: Config,
  m: GuestMessage,
): Promise<void> {
  const res = await gatewayFetch(config, "/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Idempotency-Key": `guest-${m.id}`,
    },
    body: JSON.stringify({
      to: [{ name: m.to.name, email: m.to.email }],
      subject: m.mail.subject,
      text: m.mail.text,
      html: m.mail.html ?? null,
      event: { calendar: config.gateway.calendar, id: m.bookingId },
      calendar: m.mail.calendar
        ? { method: m.mail.calendar.method, ics: m.mail.calendar.ics }
        : null,
    }),
  });
  if (!res.ok) {
    throw new Error(`Guest mail failed: ${res.status} ${await res.text()}`);
  }
}

export interface OwnerNotice {
  /** Optional outbox row ID for Idempotency-Key across retries. */
  id?: string;
  subject: string;
  text: string;
  html?: string;
  /** Attached as invite.ics, for an invitation that could not be sent. */
  calendar?: { ics: string };
  /** The guest, so replying to the notice reaches them. */
  guest: { name: string; email: string };
}

export interface NoticeDetails {
  guestName: string;
  guestEmail: string;
  notes?: string;
  callLink?: string;
}

/** "2026-12-15 10:00–10:30 UTC" */
export function formatWindow(start: string, end: string): string {
  const s = new Date(start).toISOString();
  return `${s.slice(0, 10)} ${s.slice(11, 16)}–${new Date(end).toISOString().slice(11, 16)} UTC`;
}

const guestOf = (d: NoticeDetails) => ({ name: d.guestName, email: d.guestEmail });
const who = (d: NoticeDetails) => `${d.guestName} (${d.guestEmail})`;

export function bookedNotice(
  d: NoticeDetails & { start: string; end: string },
): OwnerNotice {
  return {
    subject: `New booking: ${d.guestName}`,
    guest: guestOf(d),
    text: [
      `${who(d)} booked a meeting.`,
      "",
      `When: ${formatWindow(d.start, d.end)}`,
      d.notes ? `Notes: ${d.notes}` : "",
      d.callLink ? `\nCall: ${d.callLink}` : "",
    ]
      .filter(Boolean)
      .join("\n"),
  };
}

export function cancelledNotice(
  d: NoticeDetails & { start: string; end: string },
): OwnerNotice {
  return {
    subject: `Cancelled: ${d.guestName}`,
    guest: guestOf(d),
    text: `${who(d)} cancelled the meeting on ${formatWindow(d.start, d.end)}.`,
  };
}

export function movedNotice(
  d: NoticeDetails & {
    from: { start: string; end: string };
    to: { start: string; end: string };
  },
): OwnerNotice {
  return {
    subject: `Moved: ${d.guestName}`,
    guest: guestOf(d),
    text: [
      `${who(d)} moved the meeting.`,
      "",
      `From: ${formatWindow(d.from.start, d.from.end)}`,
      `To: ${formatWindow(d.to.start, d.to.end)}`,
      d.callLink ? `\nCall: ${d.callLink}` : "",
    ]
      .filter(Boolean)
      .join("\n"),
  };
}

/** File a notice in the owner's inbox via the gateway. */
export async function fileOwnerNotice(
  config: Config,
  notice: OwnerNotice,
): Promise<void> {
  const key = notice.id ? `owner-${notice.id}` : `owner-${crypto.randomUUID()}`;
  const res = await gatewayFetch(config, "/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Idempotency-Key": key,
    },
    body: JSON.stringify({
      to: [{ name: config.schedule.ownerName, email: "owner" }],
      subject: notice.subject,
      text: notice.text,
      html: notice.html ?? null,
      reply_to: notice.guest,
      attachments: notice.calendar
        ? [
            {
              name: "invite.ics",
              content_type: "text/calendar",
              content: Buffer.from(notice.calendar.ics, "utf8").toString(
                "base64",
              ),
            },
          ]
        : [],
    }),
  });
  if (!res.ok) {
    throw new Error(`Owner notice failed: ${res.status} ${await res.text()}`);
  }
}
