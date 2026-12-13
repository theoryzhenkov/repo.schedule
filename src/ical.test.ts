import { describe, expect, test } from "bun:test";
import {
  buildEvent,
  buildFreeBusyRequest,
  escapeText,
  foldLine,
  parseFreeBusy,
  scheduleStatuses,
  toICalUtc,
} from "./ical";

describe("parseFreeBusy", () => {
  test("reads Stalwart's free-busy-query response", () => {
    const ics = [
      "BEGIN:VCALENDAR",
      "BEGIN:VFREEBUSY",
      "DTSTART:20261214T000000Z",
      "DTEND:20261217T000000Z",
      "FREEBUSY;FBTYPE=BUSY:20261215T100000Z/20261215T103000Z",
      "END:VFREEBUSY",
      "END:VCALENDAR",
    ].join("\r\n");
    expect(parseFreeBusy(ics)).toEqual([
      { start: "2026-12-15T10:00:00.000Z", end: "2026-12-15T10:30:00.000Z" },
    ]);
  });

  test("handles folded lines, period lists, durations and skips FREE", () => {
    const ics = [
      "FREEBUSY;FBTYPE=BUSY-TENTATIVE:20261215T100000Z/PT1H,",
      " 20261215T140000Z/20261215T143000Z",
      "FREEBUSY;FBTYPE=FREE:20261215T160000Z/20261215T170000Z",
      "FREEBUSY:20261216T090000Z/P1DT2H",
    ].join("\n");
    expect(parseFreeBusy(ics)).toEqual([
      { start: "2026-12-15T10:00:00.000Z", end: "2026-12-15T11:00:00.000Z" },
      { start: "2026-12-15T14:00:00.000Z", end: "2026-12-15T14:30:00.000Z" },
      { start: "2026-12-16T09:00:00.000Z", end: "2026-12-17T11:00:00.000Z" },
    ]);
  });

  test("returns nothing for a calendar with no busy time", () => {
    expect(parseFreeBusy("BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n")).toEqual([]);
  });
});

test("toICalUtc drops separators and milliseconds", () => {
  expect(toICalUtc("2026-12-15T10:00:00.000Z")).toBe("20261215T100000Z");
  expect(() => toICalUtc("not a date")).toThrow();
});

test("escapeText escapes RFC 5545 specials", () => {
  expect(escapeText("a\\b;c,d\ne")).toBe("a\\\\b\\;c\\,d\\ne");
});

test("foldLine keeps every line within 75 octets and multi-byte chars whole", () => {
  const folded = foldLine("DESCRIPTION:" + "é".repeat(100));
  const lines = folded.split("\r\n");
  expect(lines.length).toBeGreaterThan(1);
  for (const line of lines) {
    expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
  }
  expect(lines.map((l, i) => (i ? l.slice(1) : l)).join("")).toBe(
    "DESCRIPTION:" + "é".repeat(100),
  );
});

test("buildEvent produces an invitable event", () => {
  const ics = buildEvent(
    {
      uid: "abc@schedule.theor.net",
      summary: "Meeting: Ada, Theo",
      description: "Booked by Ada\nNotes: hi",
      start: "2026-12-15T10:00:00Z",
      end: "2026-12-15T10:30:00Z",
      organizer: { name: "Theo", email: "schedule@theor.net" },
      attendees: [
        { name: "Theo", email: "theor@theor.net" },
        { name: 'Ada "Countess"', email: "ada@example.com" },
      ],
    },
    new Date("2026-12-12T12:00:00Z"),
  );
  expect(ics).toContain("DTSTART:20261215T100000Z\r\n");
  expect(ics).toContain("SUMMARY:Meeting: Ada\\, Theo\r\n");
  expect(ics).toContain("DESCRIPTION:Booked by Ada\\nNotes: hi\r\n");
  expect(ics).toContain('ORGANIZER;CN="Theo":mailto:schedule@theor.net');
  expect(ics.replace(/\r\n /g, "")).toContain(
    'ATTENDEE;CN="Theo";ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:theor@theor.net',
  );
  expect(ics.replace(/\r\n /g, "")).toContain(
    'ATTENDEE;CN="Ada Countess";ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:ada@example.com',
  );
  expect(ics).not.toContain("METHOD:");
});

test("buildFreeBusyRequest asks for one attendee's busy time", () => {
  const ics = buildFreeBusyRequest(
    {
      uid: "fb@schedule.theor.net",
      start: "2026-12-20T00:00:00Z",
      end: "2026-12-21T00:00:00Z",
      organizer: "schedule@theor.net",
      attendee: "theor@theor.net",
    },
    new Date("2026-12-13T19:00:00Z"),
  );
  expect(ics).toContain("METHOD:REQUEST\r\nBEGIN:VFREEBUSY\r\n");
  expect(ics).toContain("DTSTART:20261220T000000Z\r\nDTEND:20261221T000000Z\r\n");
  expect(ics).toContain("ORGANIZER:mailto:schedule@theor.net\r\n");
  expect(ics).toContain("ATTENDEE:mailto:theor@theor.net\r\n");
});

describe("Stalwart's schedule-response", () => {
  // Shape of a Stalwart 1.2 reply to a VFREEBUSY REQUEST on the outbox.
  const response = (status: string, busy: string) =>
    '<?xml version="1.0" encoding="UTF-8"?><A:schedule-response xmlns:D="DAV:" ' +
    'xmlns:A="urn:ietf:params:xml:ns:caldav"><A:response><A:recipient>' +
    "<D:href>mailto:theor@theor.net</D:href></A:recipient>" +
    `<A:request-status>${status}</A:request-status><A:calendar-data><![CDATA[` +
    "BEGIN:VCALENDAR\nMETHOD:REPLY\nBEGIN:VFREEBUSY\n" +
    busy +
    "END:VFREEBUSY\nEND:VCALENDAR\n]]></A:calendar-data></A:response></A:schedule-response>";

  test("yields the status and busy periods", () => {
    const xml = response("2.0;Success", "FREEBUSY;FBTYPE=BUSY:20261220T100000Z/20261220T110000Z\n");
    expect(scheduleStatuses(xml)).toEqual(["2.0;Success"]);
    expect(parseFreeBusy(xml)).toEqual([
      { start: "2026-12-20T10:00:00.000Z", end: "2026-12-20T11:00:00.000Z" },
    ]);
  });

  test("exposes a refused lookup", () => {
    expect(scheduleStatuses(response("3.7;Invalid calendar user", ""))).toEqual([
      "3.7;Invalid calendar user",
    ]);
    expect(scheduleStatuses("<html>proxy error</html>")).toEqual([]);
  });
});
