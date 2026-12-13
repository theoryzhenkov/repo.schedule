// Minimal iCalendar (RFC 5545) helpers: just enough to ask for and read
// free/busy time and to write a single booking event.

export interface BusyPeriod {
  start: string; // ISO 8601
  end: string; // ISO 8601
}

/** 2026-12-15T10:00:00.000Z -> 20261215T100000Z */
export function toICalUtc(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) throw new Error(`Invalid date: ${iso}`);
  return d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
}

/** 20261215T100000Z -> 2026-12-15T10:00:00.000Z */
export function fromICalUtc(value: string): string {
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(value);
  if (!m) throw new Error(`Unsupported iCalendar date-time: ${value}`);
  const [, y, mo, d, h, mi, s] = m;
  return new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi, +s)).toISOString();
}

/** RFC 5545 duration (e.g. PT30M, P1DT2H) in milliseconds. */
export function durationMs(value: string): number {
  const m = /^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(value);
  if (!m) throw new Error(`Unsupported iCalendar duration: ${value}`);
  const [, w, d, h, mi, s] = m.map((x) => (x ? parseInt(x, 10) : 0));
  return ((((w * 7 + d) * 24 + h) * 60 + mi) * 60 + s) * 1000;
}

function unfold(ics: string): string[] {
  return ics.replace(/\r?\n[ \t]/g, "").split(/\r?\n/);
}

/**
 * Busy periods from the FREEBUSY properties of a VFREEBUSY response.
 * Periods typed FREE are skipped; every BUSY* type counts as busy.
 */
export function parseFreeBusy(ics: string): BusyPeriod[] {
  const busy: BusyPeriod[] = [];
  for (const line of unfold(ics)) {
    const m = /^FREEBUSY((?:;[^:]*)?):(.+)$/i.exec(line);
    if (!m) continue;
    const fbtype = /;FBTYPE=([^;]+)/i.exec(m[1])?.[1].toUpperCase() ?? "BUSY";
    if (fbtype === "FREE") continue;
    for (const period of m[2].split(",")) {
      const [startRaw, endRaw] = period.trim().split("/");
      const start = fromICalUtc(startRaw);
      const end = endRaw.startsWith("P")
        ? new Date(new Date(start).getTime() + durationMs(endRaw)).toISOString()
        : fromICalUtc(endRaw);
      busy.push({ start, end });
    }
  }
  return busy;
}

/** Escape a TEXT value (RFC 5545 §3.3.11). */
export function escapeText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r?\n/g, "\\n");
}

/** Quote a parameter value such as CN; DQUOTE is not allowed inside. */
function paramValue(value: string): string {
  return `"${value.replace(/["\r\n]/g, "")}"`;
}

/** Fold a content line at 75 octets without splitting UTF-8 sequences. */
export function foldLine(line: string): string {
  const encoder = new TextEncoder();
  const parts: string[] = [];
  let current = "";
  let limit = 75;
  for (const ch of line) {
    if (encoder.encode(current + ch).length > limit) {
      parts.push(current);
      current = ch;
      limit = 74; // continuation lines start with a space
    } else {
      current += ch;
    }
  }
  parts.push(current);
  return parts.join("\r\n ");
}

export interface Person {
  name: string;
  email: string;
}

export interface BookingEvent {
  uid: string;
  summary: string;
  description: string;
  start: string; // ISO 8601
  end: string; // ISO 8601
  organizer: Person;
  attendees: Person[];
}

/**
 * A VCALENDAR with one VEVENT. Attendees carry RSVP so the CalDAV server
 * sends each an invitation on creation: by iMIP email to outside addresses,
 * straight into the calendar for its own accounts.
 */
export function buildEvent(event: BookingEvent, now = new Date()): string {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//theor.net//schedule//EN",
    "CALSCALE:GREGORIAN", // no METHOD: RFC 4791 forbids it in stored resources
    "BEGIN:VEVENT",
    `UID:${event.uid}`,
    `DTSTAMP:${toICalUtc(now.toISOString())}`,
    `DTSTART:${toICalUtc(event.start)}`,
    `DTEND:${toICalUtc(event.end)}`,
    `SUMMARY:${escapeText(event.summary)}`,
    `DESCRIPTION:${escapeText(event.description)}`,
    `ORGANIZER;CN=${paramValue(event.organizer.name)}:mailto:${event.organizer.email}`,
    ...event.attendees.map(
      (a) =>
        `ATTENDEE;CN=${paramValue(a.name)};ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:${a.email}`,
    ),
    "STATUS:CONFIRMED",
    "END:VEVENT",
    "END:VCALENDAR",
  ];
  return lines.map(foldLine).join("\r\n") + "\r\n";
}

export interface FreeBusyRequest {
  uid: string;
  start: string; // ISO 8601
  end: string; // ISO 8601
  organizer: string; // email
  attendee: string; // email whose busy time is asked for
}

/** An iTIP VFREEBUSY REQUEST, POSTed to the organizer's schedule outbox. */
export function buildFreeBusyRequest(req: FreeBusyRequest, now = new Date()): string {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//theor.net//schedule//EN",
    "METHOD:REQUEST",
    "BEGIN:VFREEBUSY",
    `UID:${req.uid}`,
    `DTSTAMP:${toICalUtc(now.toISOString())}`,
    `DTSTART:${toICalUtc(req.start)}`,
    `DTEND:${toICalUtc(req.end)}`,
    `ORGANIZER:mailto:${req.organizer}`,
    `ATTENDEE:mailto:${req.attendee}`,
    "END:VFREEBUSY",
    "END:VCALENDAR",
  ];
  return lines.map(foldLine).join("\r\n") + "\r\n";
}

/**
 * Request statuses of a CalDAV schedule-response, one per recipient
 * (RFC 6638 §6.1.4), e.g. "2.0;Success".
 */
export function scheduleStatuses(xml: string): string[] {
  return [...xml.matchAll(/<(?:\w+:)?request-status>([^<]*)</g)].map((m) => m[1].trim());
}
