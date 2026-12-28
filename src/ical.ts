// Minimal iCalendar (RFC 5545) helpers: just enough to read a CalDAV
// free-busy-query response and write a single booking event.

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

function validZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/**
 * An IANA zone from a TZID: the value itself, or its trailing Area/City
 * after a vendor prefix such as "/mozilla.org/20070129_1/Europe/Berlin".
 * Null for anything else, e.g. Outlook's "W. Europe Standard Time".
 */
export function ianaZone(tzid: string): string | null {
  const name = tzid.replace(/^"|"$/g, "");
  if (validZone(name)) return name;
  const parts = name.split("/").filter(Boolean);
  for (let n = parts.length - 1; n >= 2; n--) {
    const candidate = parts.slice(-n).join("/");
    if (validZone(candidate)) return candidate;
  }
  return null;
}

/** Offset of `tz` from UTC in ms at the instant `t`. */
function zoneOffsetMs(tz: string, t: number): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
  }).formatToParts(new Date(t));
  const get = (type: string) => +parts.find((p) => p.type === type)!.value;
  const local = Date.UTC(
    get("year"),
    get("month") - 1,
    get("day"),
    get("hour"),
    get("minute"),
    get("second"),
  );
  return local - Math.floor(t / 1000) * 1000;
}

/**
 * 20261231T110000 in an IANA zone -> ISO instant. A repeated local time
 * (clocks going back) resolves to its first occurrence; a skipped one
 * (clocks going forward) uses the offset from before the change, as
 * RFC 5545 prescribes.
 */
export function zonedToUtc(local: string, tz: string): string {
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})$/.exec(local);
  if (!m) throw new Error(`Unsupported iCalendar date-time: ${local}`);
  const [, y, mo, d, h, mi, sec] = m;
  const guess = Date.UTC(+y, +mo - 1, +d, +h, +mi, +sec);
  const DAY = 86_400_000;
  const before = zoneOffsetMs(tz, guess - DAY);
  const after = zoneOffsetMs(tz, guess + DAY);
  const valid = [before, after]
    .map((off) => guess - off)
    .filter((t, i, all) => zoneOffsetMs(tz, t) === guess - t && all.indexOf(t) === i);
  const t = valid.length ? Math.min(...valid) : guess - before;
  return new Date(t).toISOString();
}

export interface EventState {
  start: string; // ISO 8601
  end: string; // ISO 8601
  status: string; // CONFIRMED, CANCELLED, TENTATIVE; CONFIRMED if absent
  /** SEQUENCE; 0 if absent. */
  sequence: number;
}

/**
 * Current time, status and SEQUENCE of the first VEVENT in a stored event.
 * Understands UTC date-times and local times with an IANA TZID (embedded
 * VTIMEZONEs are ignored). Floating times, dates and unknown zones throw
 * rather than guess an instant.
 */
export function parseEventState(ics: string): EventState {
  const props = new Map<string, { params: string; value: string }>();
  let inEvent = false;
  let depth = 0; // nested components such as VALARM
  for (const line of unfold(ics)) {
    if (/^BEGIN:VEVENT$/i.test(line)) {
      if (props.size) break;
      inEvent = true;
    } else if (!inEvent) {
      continue;
    } else if (/^END:VEVENT$/i.test(line)) {
      break;
    } else if (/^BEGIN:/i.test(line)) {
      depth++;
    } else if (/^END:/i.test(line)) {
      depth--;
    } else if (depth === 0) {
      const m = /^([A-Za-z-]+)((?:;[^:]*)?):(.*)$/.exec(line);
      if (m) props.set(m[1].toUpperCase(), { params: m[2], value: m[3] });
    }
  }
  if (!inEvent) throw new Error("No VEVENT in stored event");

  const utc = (name: string): string | undefined => {
    const p = props.get(name);
    if (!p) return undefined;
    if (p.value.endsWith("Z"))
      return fromICalUtc(p.value);
    const tzid = /;TZID=([^;:]+|"[^"]*")/i.exec(p.params)?.[1];
    const zone = tzid ? ianaZone(tzid) : null;
    if (!zone)
      throw new Error(`Unsupported ${name} (no UTC or IANA zone): ${p.params}:${p.value}`);
    return zonedToUtc(p.value, zone);
  };

  const start = utc("DTSTART");
  if (!start) throw new Error("Stored event has no DTSTART");
  let end = utc("DTEND");
  const duration = props.get("DURATION");
  if (!end && duration)
    end = new Date(new Date(start).getTime() + durationMs(duration.value)).toISOString();
  if (!end) throw new Error("Stored event has no DTEND or DURATION");

  const sequence = parseInt(props.get("SEQUENCE")?.value ?? "0", 10);
  return {
    start,
    end,
    status: props.get("STATUS")?.value.trim().toUpperCase() ?? "CONFIRMED",
    sequence: isNaN(sequence) ? 0 : sequence,
  };
}

/**
 * Who mails this attendee, from SCHEDULE-AGENT in a stored event (SERVER when
 * absent, RFC 6638 §7.1); null if they are not on the event.
 */
export function scheduleAgent(ics: string, email: string): "CLIENT" | "SERVER" | null {
  for (const line of unfold(ics)) {
    const m = /^ATTENDEE((?:;(?:"[^"]*"|[^":])*)?):mailto:(.+)$/i.exec(line);
    if (!m || m[2].trim().toLowerCase() !== email.toLowerCase()) continue;
    const agent = /;SCHEDULE-AGENT="?([A-Z-]+)/i.exec(m[1].replace(/=("[^"]*")/g, (_, q) => "=" + q.replace(/;/g, "")))?.[1];
    return !agent || agent.toUpperCase() === "SERVER" ? "SERVER" : "CLIENT";
  }
  return null;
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
export function paramValue(value: string): string {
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

export interface BookingEvent {
  uid: string;
  summary: string;
  description: string;
  start: string; // ISO 8601
  end: string; // ISO 8601
  organizer: { name: string; email: string };
  attendee: { name: string; email: string };
  /** Call link, shown as the location and as a clickable URL. */
  location?: string;
  /**
   * SEQUENCE. Clients and servers ignore an update that does not raise it,
   * so every write for a UID needs a higher value than the one before.
   */
  sequence?: number;
  /** CANCELLED makes the server send the attendee a cancellation. */
  status?: "CONFIRMED" | "CANCELLED";
  /** Minutes before the start at which to raise a display alarm; one VALARM each. */
  reminderMinutes?: number[];
  /** CLIENT keeps the server from mailing the attendee: the app does it. */
  agent?: "CLIENT" | "SERVER";
}

/**
 * Monotonic SEQUENCE for writes the app cannot read back: seconds since
 * 2026-01-01 UTC. It stays within a 32-bit integer until 2094 and sits far
 * above whatever a calendar client reaches by adding 1 per edit.
 */
export function eventSequence(now = new Date()): number {
  return Math.floor((now.getTime() - Date.UTC(2026, 0, 1)) / 1000);
}

function alarm(minutes: number, summary: string): string[] {
  return [
    "BEGIN:VALARM",
    "ACTION:DISPLAY",
    `DESCRIPTION:${escapeText(summary)}`,
    `TRIGGER:-PT${minutes}M`,
    "END:VALARM",
  ];
}

/**
 * A VCALENDAR with one VEVENT. The attendee carries RSVP, so unless `agent`
 * is CLIENT the CalDAV server sends them an iMIP invitation on creation.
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
    ...(event.location
      ? [`LOCATION:${escapeText(event.location)}`, `URL:${event.location}`]
      : []),
    `ORGANIZER;CN=${paramValue(event.organizer.name)}:mailto:${event.organizer.email}`,
    `ATTENDEE${event.agent === "CLIENT" ? ";SCHEDULE-AGENT=CLIENT" : ""};CN=${paramValue(event.attendee.name)};ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:${event.attendee.email}`,
    ...(event.sequence === undefined ? [] : [`SEQUENCE:${event.sequence}`]),
    `STATUS:${event.status ?? "CONFIRMED"}`,
    ...(event.reminderMinutes ?? []).flatMap((m) => alarm(m, event.summary)),
    "END:VEVENT",
    "END:VCALENDAR",
  ];
  return lines.map(foldLine).join("\r\n") + "\r\n";
}
