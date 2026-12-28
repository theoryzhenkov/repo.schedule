import { describe, expect, test } from "bun:test";
import {
  buildEvent,
  escapeText,
  eventSequence,
  foldLine,
  ianaZone,
  parseEventState,
  parseFreeBusy,
  toICalUtc,
  zonedToUtc,
  scheduleAgent,
} from "./ical";
import { parseReminderMinutes } from "./config";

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
      organizer: { name: "Theo", email: "theor@theor.net" },
      attendee: { name: 'Ada "Countess"', email: "ada@example.com" },
    },
    new Date("2026-12-12T12:00:00Z"),
  );
  expect(ics).toContain("DTSTART:20261215T100000Z\r\n");
  expect(ics).toContain("SUMMARY:Meeting: Ada\\, Theo\r\n");
  expect(ics).toContain("DESCRIPTION:Booked by Ada\\nNotes: hi\r\n");
  expect(ics).toContain('ORGANIZER;CN="Theo":mailto:theor@theor.net');
  expect(ics.replace(/\r\n /g, "")).toContain(
    'ATTENDEE;CN="Ada Countess";ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:ada@example.com',
  );
  expect(ics).not.toContain("METHOD:");
});

test("buildEvent puts a call link in LOCATION and URL", () => {
  const link = "https://meet.example.com/abc?jwt=a.b-c_d.e";
  const ics = buildEvent({
    uid: "x@schedule.theor.net",
    summary: "Meeting",
    description: "",
    start: "2026-12-15T10:00:00Z",
    end: "2026-12-15T10:30:00Z",
    organizer: { name: "Theo", email: "theor@theor.net" },
    attendee: { name: "Ada", email: "ada@example.com" },
    location: link,
  }).replace(/\r\n /g, "");
  expect(ics).toContain(`LOCATION:${link}\r\n`);
  expect(ics).toContain(`URL:${link}\r\n`);
});

const base = {
  uid: "x@schedule.theor.net",
  summary: "Meeting: Ada",
  description: "",
  start: "2026-12-15T10:00:00Z",
  end: "2026-12-15T10:30:00Z",
  organizer: { name: "Theo", email: "theor@theor.net" },
  attendee: { name: "Ada", email: "ada@example.com" },
};

test("buildEvent defaults to a confirmed event with no SEQUENCE or alarms", () => {
  const ics = buildEvent(base);
  expect(ics).toContain("STATUS:CONFIRMED\r\n");
  expect(ics).not.toContain("SEQUENCE");
  expect(ics).not.toContain("VALARM");
});

test("buildEvent writes SEQUENCE and STATUS:CANCELLED", () => {
  const ics = buildEvent({ ...base, sequence: 1234, status: "CANCELLED" });
  expect(ics).toContain("SEQUENCE:1234\r\n");
  expect(ics).toContain("STATUS:CANCELLED\r\n");
  expect(ics).not.toContain("STATUS:CONFIRMED");
});

test("buildEvent writes one VALARM per reminder inside the VEVENT", () => {
  const ics = buildEvent({ ...base, reminderMinutes: [60, 10] });
  const alarms = ics.match(/BEGIN:VALARM\r\nACTION:DISPLAY\r\nDESCRIPTION:[^\r]*\r\nTRIGGER:-PT(\d+)M\r\nEND:VALARM/g);
  expect(alarms).toHaveLength(2);
  expect(ics).toContain("TRIGGER:-PT60M\r\n");
  expect(ics).toContain("TRIGGER:-PT10M\r\n");
  expect(ics.indexOf("END:VALARM")).toBeLessThan(ics.indexOf("END:VEVENT"));
});

test("eventSequence counts seconds since 2026-01-01 and only rises", () => {
  expect(eventSequence(new Date("2026-01-01T00:00:00Z"))).toBe(0);
  expect(eventSequence(new Date("2026-01-01T00:01:00Z"))).toBe(60);
  const a = eventSequence(new Date("2026-12-15T10:00:00Z"));
  expect(eventSequence(new Date("2026-12-15T10:00:01Z"))).toBe(a + 1);
  expect(eventSequence(new Date("2090-01-01T00:00:00Z"))).toBeLessThan(2 ** 31);
});

test("parseReminderMinutes reads a comma list; empty disables", () => {
  expect(parseReminderMinutes("60")).toEqual([60]);
  expect(parseReminderMinutes("1440, 60,10")).toEqual([1440, 60, 10]);
  expect(parseReminderMinutes("")).toEqual([]);
  expect(() => parseReminderMinutes("60,soon")).toThrow();
  expect(() => parseReminderMinutes("0")).toThrow();
  expect(() => parseReminderMinutes("-5")).toThrow();
});

describe("parseEventState", () => {
  const event = (lines: string[]) =>
    ["BEGIN:VCALENDAR", "BEGIN:VEVENT", ...lines, "END:VEVENT", "END:VCALENDAR"].join("\r\n");

  test("reads what buildEvent wrote", () => {
    const ics = buildEvent({
      ...base,
      sequence: 77,
      status: "CANCELLED",
      reminderMinutes: [60],
    });
    expect(parseEventState(ics)).toEqual({
      start: "2026-12-15T10:00:00.000Z",
      end: "2026-12-15T10:30:00.000Z",
      status: "CANCELLED",
      sequence: 77,
    });
  });

  test("defaults status to CONFIRMED and sequence to 0", () => {
    const s = parseEventState(event(["DTSTART:20261215T100000Z", "DTEND:20261215T110000Z"]));
    expect(s.status).toBe("CONFIRMED");
    expect(s.sequence).toBe(0);
  });

  test("derives the end from DURATION and unfolds long lines", () => {
    const s = parseEventState(
      event(["DTSTART:20261215T1000", " 00Z", "DURATION:PT45M", "SEQUENCE:3"]),
    );
    expect(s.end).toBe("2026-12-15T10:45:00.000Z");
    expect(s.sequence).toBe(3);
  });

  test("ignores properties of nested components", () => {
    const s = parseEventState(
      event([
        "DTSTART:20261215T100000Z",
        "DTEND:20261215T103000Z",
        "BEGIN:VALARM",
        "TRIGGER:-PT10M",
        "STATUS:CANCELLED",
        "SEQUENCE:99",
        "END:VALARM",
      ]),
    );
    expect(s.status).toBe("CONFIRMED");
    expect(s.sequence).toBe(0);
  });

  test("converts Berlin winter and summer local times, ignoring the VTIMEZONE", () => {
    const winter = parseEventState(
      [
        "BEGIN:VCALENDAR",
        "BEGIN:VTIMEZONE",
        "TZID:Europe/Berlin",
        "BEGIN:STANDARD",
        "DTSTART:19701025T030000",
        "TZOFFSETFROM:+0200",
        "TZOFFSETTO:+0100",
        "END:STANDARD",
        "END:VTIMEZONE",
        "BEGIN:VEVENT",
        "DTSTART;TZID=Europe/Berlin:20261231T110000",
        "DTEND;TZID=Europe/Berlin:20261231T113000",
        "SEQUENCE:5",
        "END:VEVENT",
        "END:VCALENDAR",
      ].join("\r\n"),
    );
    expect(winter.start).toBe("2026-12-31T10:00:00.000Z");
    expect(winter.end).toBe("2026-12-31T10:30:00.000Z");
    expect(winter.sequence).toBe(5);

    const summer = parseEventState(
      event(["DTSTART;TZID=Europe/Berlin:20260715T110000", "DTEND;TZID=Europe/Berlin:20260715T113000"]),
    );
    expect(summer.start).toBe("2026-07-15T09:00:00.000Z");
  });

  test("accepts a prefixed TZID and a quoted one", () => {
    const s = parseEventState(
      event([
        "DTSTART;TZID=/mozilla.org/20070129_1/Europe/Berlin:20260715T110000",
        'DTEND;TZID="Europe/Berlin":20260715T113000',
      ]),
    );
    expect(s.start).toBe("2026-07-15T09:00:00.000Z");
    expect(s.end).toBe("2026-07-15T09:30:00.000Z");
  });

  test("fails loudly on unknown zones and malformed times", () => {
    expect(() =>
      parseEventState(event(["DTSTART;TZID=W. Europe Standard Time:20261215T110000", "DTEND;TZID=W. Europe Standard Time:20261215T113000"])),
    ).toThrow(/IANA/);
    expect(() => parseEventState(event(["DTSTART:20261215T100000", "DTEND:20261215T103000Z"]))).toThrow();
    expect(() => parseEventState(event(["DTSTART;VALUE=DATE:20261215", "DTEND;VALUE=DATE:20261216"]))).toThrow();
    expect(() => parseEventState(event(["DTSTART:20261215T100000Z"]))).toThrow(/DTEND/);
    expect(() => parseEventState("BEGIN:VCALENDAR\r\nEND:VCALENDAR")).toThrow(/VEVENT/);
  });
});

describe("zonedToUtc", () => {
  test("handles the DST gap and overlap sensibly", () => {
    // 2026-03-29 02:30 does not exist in Berlin: uses the pre-change +01:00
    expect(zonedToUtc("20260329T023000", "Europe/Berlin")).toBe("2026-03-29T01:30:00.000Z");
    // 2026-10-25 02:30 happens twice: first (summer, +02:00) occurrence
    expect(zonedToUtc("20261025T023000", "Europe/Berlin")).toBe("2026-10-25T00:30:00.000Z");
    expect(zonedToUtc("20261025T031500", "Europe/Berlin")).toBe("2026-10-25T02:15:00.000Z");
  });

  test("works west of UTC and for UTC itself", () => {
    expect(zonedToUtc("20261231T110000", "America/New_York")).toBe("2026-12-31T16:00:00.000Z");
    expect(zonedToUtc("20261231T110000", "UTC")).toBe("2026-12-31T11:00:00.000Z");
  });

  test("ianaZone strips prefixes and rejects non-IANA names", () => {
    expect(ianaZone("Europe/Berlin")).toBe("Europe/Berlin");
    expect(ianaZone("/mozilla.org/20070129_1/America/Argentina/Buenos_Aires")).toBe(
      "America/Argentina/Buenos_Aires",
    );
    expect(ianaZone("W. Europe Standard Time")).toBeNull();
    expect(ianaZone("/foo/Nowhere/Land")).toBeNull();
  });
});

describe("scheduleAgent", () => {
  const ics = (line: string) => `BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\n${line}\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`;
  test("reads the mark, wherever a client puts it", () => {
    expect(scheduleAgent(ics('ATTENDEE;SCHEDULE-AGENT=CLIENT;CN="Maya; O: x":mailto:maya@x.io'), "maya@x.io")).toBe("CLIENT");
    expect(scheduleAgent(ics("ATTENDEE;CN=Maya;PARTSTAT=ACCEPTED;SCHEDULE-AGENT=CLIENT:MAILTO:Maya@X.io"), "maya@x.io")).toBe("CLIENT");
  });
  test("defaults to the server, and is null for someone not invited", () => {
    expect(scheduleAgent(ics("ATTENDEE;CN=Maya:mailto:maya@x.io"), "maya@x.io")).toBe("SERVER");
    expect(scheduleAgent(ics("ATTENDEE;CN=Theo:mailto:theo@x.io"), "maya@x.io")).toBeNull();
  });
  test("a guest's name cannot forge the mark", () => {
    expect(scheduleAgent(ics('ATTENDEE;CN="x;SCHEDULE-AGENT=CLIENT":mailto:maya@x.io'), "maya@x.io")).toBe("SERVER");
  });
});
