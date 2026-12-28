// iTIP messages (RFC 5546) that the app mails to the guest itself. The event
// stored in the owner's calendar marks the guest SCHEDULE-AGENT=CLIENT, so
// Stalwart sends nothing and this message is the invitation, update or
// cancellation. Same UID and a higher SEQUENCE than the last message make a
// client update its copy in place.
import { escapeText, foldLine, paramValue, toICalUtc } from "./ical";

/** PUBLISH is for a file the guest adds by hand: no attendee, no reply. */
export type ItipMethod = "REQUEST" | "CANCEL" | "PUBLISH";

export interface ItipEvent {
  uid: string;
  /** Must rise with every message for this UID. */
  sequence: number;
  start: string; // ISO 8601
  end: string; // ISO 8601
  summary: string;
  description: string;
  /** Call link: LOCATION and URL. */
  location?: string;
  organizer: { name: string; email: string };
  attendee: { name: string; email: string };
}

/** A VCALENDAR with METHOD and one VEVENT, ready for a text/calendar part. */
export function buildItip(method: ItipMethod, ev: ItipEvent, now = new Date()): string {
  if (!Number.isInteger(ev.sequence) || ev.sequence < 0)
    throw new Error(`Invalid SEQUENCE: ${ev.sequence}`);
  const cancel = method === "CANCEL";
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//theor.net//schedule//EN",
    "CALSCALE:GREGORIAN",
    `METHOD:${method}`,
    "BEGIN:VEVENT",
    `UID:${ev.uid}`,
    `SEQUENCE:${ev.sequence}`,
    `DTSTAMP:${toICalUtc(now.toISOString())}`,
    `DTSTART:${toICalUtc(ev.start)}`,
    `DTEND:${toICalUtc(ev.end)}`,
    `SUMMARY:${escapeText(ev.summary)}`,
    `DESCRIPTION:${escapeText(ev.description)}`,
    ...(ev.location ? [`LOCATION:${escapeText(ev.location)}`, `URL:${ev.location}`] : []),
    `ORGANIZER;CN=${paramValue(ev.organizer.name)}:mailto:${ev.organizer.email}`,
    // A cancellation asks for no reply.
    ...(method === "PUBLISH" ? [] : [`ATTENDEE;CN=${paramValue(ev.attendee.name)};ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION${cancel ? "" : ";RSVP=TRUE"}:mailto:${ev.attendee.email}`]),
    `STATUS:${cancel ? "CANCELLED" : "CONFIRMED"}`,
    "TRANSP:OPAQUE",
    "END:VEVENT",
    "END:VCALENDAR",
  ];
  return lines.map(foldLine).join("\r\n") + "\r\n";
}
