import { describe, expect, test } from "bun:test";
import { buildItip, type ItipEvent } from "./itip";

const ev: ItipEvent = {
  uid: "abc@schedule.theor.net",
  sequence: 30672000,
  start: "2026-12-22T16:00:00.000Z",
  end: "2026-12-22T16:45:00.000Z",
  summary: "Meeting: Ada & Theo",
  description: "Join the call: https://meet.theor.net/r?jwt=x",
  location: "https://meet.theor.net/r?jwt=x",
  organizer: { name: "Theo Ryzhenkov", email: "theo@theor.net" },
  attendee: { name: "Ada Countess", email: "ada@example.com" },
};
const now = new Date("2026-12-20T14:10:00Z");
const unfold = (s: string) => s.replace(/\r\n[ \t]/g, "");
const line = (ics: string, name: string) => unfold(ics).split("\r\n").filter((l) => l.startsWith(name));

describe("iTIP REQUEST", () => {
  const ics = buildItip("REQUEST", ev, now);

  test("names the method once, at the calendar level", () => {
    expect(line(ics, "METHOD:")).toEqual(["METHOD:REQUEST"]);
    expect(ics.indexOf("METHOD:")).toBeLessThan(ics.indexOf("BEGIN:VEVENT"));
  });

  test("carries UID, SEQUENCE and a confirmed status", () => {
    expect(line(ics, "UID:")).toEqual(["UID:abc@schedule.theor.net"]);
    expect(line(ics, "SEQUENCE:")).toEqual(["SEQUENCE:30672000"]);
    expect(line(ics, "STATUS:")).toEqual(["STATUS:CONFIRMED"]);
    expect(line(ics, "DTSTAMP:")).toEqual(["DTSTAMP:20261220T141000Z"]);
    expect(line(ics, "DTSTART:")).toEqual(["DTSTART:20261222T160000Z"]);
    expect(line(ics, "DTEND:")).toEqual(["DTEND:20261222T164500Z"]);
  });

  test("asks the guest to reply; no scheduling-agent parameter goes out", () => {
    expect(line(ics, "ATTENDEE")).toEqual([
      'ATTENDEE;CN="Ada Countess";ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:ada@example.com',
    ]);
    expect(line(ics, "ORGANIZER")).toEqual(['ORGANIZER;CN="Theo Ryzhenkov":mailto:theo@theor.net']);
    expect(ics).not.toContain("SCHEDULE-AGENT");
  });

  test("puts the call link in LOCATION and URL", () => {
    expect(line(ics, "LOCATION:")).toEqual(["LOCATION:https://meet.theor.net/r?jwt=x"]);
    expect(line(ics, "URL:")).toEqual(["URL:https://meet.theor.net/r?jwt=x"]);
  });

  test("is valid CRLF iCalendar with folded lines", () => {
    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
    expect(ics.split("\r\n").every((l) => new TextEncoder().encode(l).length <= 75)).toBe(true);
    expect(ics.replace(/\r\n/g, "")).not.toContain("\n");
  });
});

describe("iTIP CANCEL", () => {
  const ics = buildItip("CANCEL", { ...ev, sequence: ev.sequence + 1 }, now);

  test("keeps the UID, raises SEQUENCE and cancels", () => {
    expect(line(ics, "METHOD:")).toEqual(["METHOD:CANCEL"]);
    expect(line(ics, "UID:")).toEqual(["UID:abc@schedule.theor.net"]);
    expect(line(ics, "SEQUENCE:")).toEqual(["SEQUENCE:30672001"]);
    expect(line(ics, "STATUS:")).toEqual(["STATUS:CANCELLED"]);
  });

  test("asks for no reply", () => {
    expect(line(ics, "ATTENDEE")[0]).not.toContain("RSVP");
  });
});

test("rejects a SEQUENCE that clients would mishandle", () => {
  expect(() => buildItip("REQUEST", { ...ev, sequence: -1 })).toThrow("SEQUENCE");
  expect(() => buildItip("REQUEST", { ...ev, sequence: 1.5 })).toThrow("SEQUENCE");
});

test("escapes text so a guest's name or notes can't add properties", () => {
  const ics = buildItip("REQUEST", { ...ev, summary: "a;b,c\nATTENDEE:mailto:x@y", attendee: { name: 'Ada "A"\r\nX', email: "ada@example.com" } }, now);
  expect(line(ics, "SUMMARY:")).toEqual(["SUMMARY:a\\;b\\,c\\nATTENDEE:mailto:x@y"]);
  expect(line(ics, "ATTENDEE").length).toBe(1);
  expect(line(ics, "ATTENDEE")[0]).toContain('CN="Ada AX"');
});
