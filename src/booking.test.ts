import { describe, expect, test } from "bun:test";
import type { Config } from "./config";
import {
  bookingDescription,
  bookingEvent,
  bookingSummary,
  durationRange,
  manageUrl,
  minutesBetween,
  nextSequence,
  rulesFor,
  validateDuration,
  validateWindow,
  withCurrentTimes,
} from "./booking";
import { buildEvent, eventSequence } from "./ical";
import { isSlotFree } from "./availability";
import type { Booking } from "./token";

const intro = { slug: "intro", title: "Intro call", duration: 30 };
const workshop = {
  slug: "workshop",
  title: "Workshop",
  duration: 60,
  workingDays: [6],
  workingHoursStart: "13:00",
  workingHoursEnd: "15:00",
};

const config = {
  stalwart: { senderEmail: "theor@theor.net" },
  schedule: {
    ownerName: "Theo",
    workingDays: [1, 2, 3, 4, 5],
    workingHoursStart: "09:00",
    workingHoursEnd: "17:00",
    slotDurations: [15, 30, 45, 60],
    maxDurationMinutes: 480,
    slotStepMinutes: 15,
    maxDaysAhead: 30,
    meetingTypes: [intro, workshop],
    reminderMinutes: [60, 10],
  },
  manage: { secret: "s", publicUrl: "https://schedule.theor.net" },
} as unknown as Config;

const now = new Date("2026-12-14T12:00:00Z"); // a Monday
const rules = rulesFor(config);
const slot = (iso: string, minutes = 30) => {
  const start = new Date(iso);
  return [start, new Date(start.getTime() + minutes * 60_000)] as const;
};
const check = (iso: string, minutes = 30, r = rules) =>
  validateWindow(config, r, ...slot(iso, minutes), now);

describe("rulesFor and durations", () => {
  test("untyped uses the global rules and duration range", () => {
    expect(rules).toEqual({
      workingDays: [1, 2, 3, 4, 5],
      workingHoursStart: "09:00",
      workingHoursEnd: "17:00",
    });
    expect(durationRange(config)).toEqual({ min: 15, max: 480 });
  });

  test("a type overrides what it sets and inherits the rest", () => {
    expect(rulesFor(config, intro)).toEqual(rules);
    expect(rulesFor(config, workshop)).toEqual({
      workingDays: [6],
      workingHoursStart: "13:00",
      workingHoursEnd: "15:00",
    });
    expect(durationRange(config, intro)).toEqual({ min: 30, max: 30 });
  });

  test("validateDuration pins a typed booking to its duration", () => {
    expect(validateDuration(config, intro, 30)).toBeNull();
    expect(validateDuration(config, intro, 45)).not.toBeNull();
    expect(validateDuration(config, undefined, 45)).toBeNull();
    expect(validateDuration(config, undefined, 20)).not.toBeNull();
    expect(validateDuration(config, undefined, 75)).toBeNull();
  });
});

describe("validateWindow", () => {
  test("accepts a slot inside working hours on a working day", () => {
    expect(check("2026-12-15T09:00:00Z")).toBeNull();
    expect(check("2026-12-15T16:30:00Z")).toBeNull(); // ends exactly at close
  });

  test("rejects slots outside working hours", () => {
    expect(check("2026-12-15T08:45:00Z")).toBe("Outside working hours.");
    expect(check("2026-12-15T16:45:00Z")).toBe("Outside working hours."); // runs past close
    expect(check("2026-12-15T23:45:00Z")).toBe("Outside working hours.");
  });

  test("hours are UTC, whatever offset the slot is written in", () => {
    expect(check("2026-12-15T10:00:00+02:00")).toBe("Outside working hours."); // 08:00Z
    expect(check("2026-12-15T11:00:00+02:00")).toBeNull(); // 09:00Z
  });

  test("rejects non-working days, the past and the far future", () => {
    expect(check("2026-12-19T10:00:00Z")).toBe("Not a working day."); // Saturday
    expect(check("2026-12-14T11:00:00Z")).toBe("Cannot book in the past.");
    expect(check("2026-12-13T10:00:00Z")).toBe("Cannot book in the past.");
    expect(check("2027-02-01T10:00:00Z")).toMatch(/days ahead/);
  });

  test("rejects invalid or sub-minute times", () => {
    expect(check("nonsense")).toBe("Invalid slot time");
    expect(check("2026-12-15T10:00:30Z")).toBe("Invalid slot time");
  });

  test("applies a type's own days and hours", () => {
    const r = rulesFor(config, workshop);
    expect(check("2026-12-19T13:00:00Z", 60, r)).toBeNull(); // Saturday
    expect(check("2026-12-19T14:00:00Z", 60, r)).toBeNull(); // ends at close
    expect(check("2026-12-19T14:15:00Z", 60, r)).toBe("Outside working hours.");
    expect(check("2026-12-19T12:00:00Z", 60, r)).toBe("Outside working hours.");
    expect(check("2026-12-15T13:00:00Z", 60, r)).toBe("Not a working day."); // Tuesday
  });

  test("supports wrap-around working hours past UTC midnight", () => {
    const late = { workingDays: [1, 2, 3, 4, 5], workingHoursStart: "10:00", workingHoursEnd: "02:00" };
    // Mon 23:00 -> Tue 01:00 (inside Mon's 10:00..02:00 window)
    expect(check("2026-12-14T23:00:00Z", 120, late)).toBeNull();
    // Fri 23:00 -> Sat 02:00 (ends exactly at Fri's close)
    expect(check("2026-12-18T23:00:00Z", 180, late)).toBeNull();
    // Sat 00:30 -> Sat 01:30 (inside Fri's wrap-around tail, even though Sat is off)
    expect(check("2026-12-19T00:30:00Z", 60, late)).toBeNull();
    // Sat 01:30 -> Sat 02:30 (runs past Fri's 02:00 close)
    expect(check("2026-12-19T01:30:00Z", 60, late)).toBe("Outside working hours.");
    // Sat 02:00 -> Sat 03:00 (Sat is not a working day, past Fri's tail)
    expect(check("2026-12-19T02:00:00Z", 60, late)).toBe("Not a working day.");
  });

  test("supports continuous bookings across consecutive working days", () => {
    const allDay = { workingDays: [1, 2, 3, 4, 5], workingHoursStart: "00:00", workingHoursEnd: "24:00" };
    // Mon 22:00 -> Tue 02:00 (4 hours crossing midnight between Mon and Tue)
    expect(check("2026-12-14T22:00:00Z", 240, allDay)).toBeNull();
    // Fri 22:00 -> Sat 00:00 (ends at Fri's close)
    expect(check("2026-12-18T22:00:00Z", 120, allDay)).toBeNull();
    // Fri 22:00 -> Sat 02:00 (Sat is not a working day)
    expect(check("2026-12-18T22:00:00Z", 240, allDay)).toBe("Outside working hours.");
  });
});

const booking: Booking = {
  id: "7c1f",
  name: "Ada",
  email: "ada@example.com",
  notes: "Hello",
  type: "intro",
  start: "2026-12-15T10:00:00.000Z",
  end: "2026-12-15T10:30:00.000Z",
};

describe("booking event", () => {
  test("summary uses the type title, else Meeting", () => {
    expect(bookingSummary(config, booking)).toBe("Intro call: Ada & Theo");
    expect(bookingSummary(config, { ...booking, type: undefined })).toBe("Meeting: Ada & Theo");
    expect(bookingSummary(config, { ...booking, type: "gone" })).toBe("Meeting: Ada & Theo");
  });

  test("description lists details, call link and manage link", () => {
    expect(bookingDescription(booking)).toBe(
      "Booked by Ada (ada@example.com)\nDuration: 30 min\nNotes: Hello",
    );
    expect(
      bookingDescription(booking, { callLink: "https://m/x", manageUrl: "https://s/manage?t=T" }),
    ).toBe(
      "Booked by Ada (ada@example.com)\nDuration: 30 min\nNotes: Hello\n\n" +
        "Join the call: https://m/x\nReschedule or cancel: https://s/manage?t=T",
    );
  });

  test("manageUrl points at /manage with the token", () => {
    expect(manageUrl(config.manage!, "a.b")).toBe("https://schedule.theor.net/manage?t=a.b");
  });

  test("a live booking carries reminders, a rising SEQUENCE and the same UID", () => {
    const early = bookingEvent(config, booking, { now: new Date("2026-12-14T12:00:00Z") });
    const late = bookingEvent(config, booking, { now: new Date("2026-12-14T12:00:01Z") });
    expect(early.uid).toBe("7c1f@schedule.theor.net");
    expect(early.status).toBe("CONFIRMED");
    expect(early.reminderMinutes).toEqual([60, 10]);
    expect(late.sequence!).toBeGreaterThan(early.sequence!);
  });

  test("a cancelled booking is CANCELLED, keeps its UID and drops reminders", () => {
    const ev = bookingEvent(config, booking, { cancelled: true });
    const ics = buildEvent(ev);
    expect(ics).toContain("UID:7c1f@schedule.theor.net\r\n");
    expect(ics).toContain("STATUS:CANCELLED\r\n");
    expect(ics).not.toContain("VALARM");
  });
});

describe("updates against the stored event", () => {
  const stored = {
    start: "2026-12-15T10:00:00.000Z",
    end: "2026-12-15T11:00:00.000Z",
    status: "CONFIRMED",
    sequence: 4,
  };

  test("nextSequence is above both the stored value and the clock-derived one", () => {
    const t = new Date("2026-12-15T09:00:00Z");
    expect(nextSequence(4, t)).toBe(eventSequence(t));
    expect(nextSequence(eventSequence(t) + 50, t)).toBe(eventSequence(t) + 51);
  });

  test("withCurrentTimes takes the server's times and keeps the rest", () => {
    const current = withCurrentTimes(booking, stored);
    expect(current).toEqual({ ...booking, start: stored.start, end: stored.end });
    expect(minutesBetween(current.start, current.end)).toBe(60); // owner stretched it
  });

  test("an explicit sequence is written to the event", () => {
    expect(bookingEvent(config, booking, { sequence: 9 }).sequence).toBe(9);
  });

  test("moving a 1-hour call 30 min later works against its current interval", () => {
    const busy = [{ start: stored.start, end: stored.end }];
    const start = new Date("2026-12-15T10:30:00Z");
    const end = new Date("2026-12-15T11:30:00Z");
    expect(isSlotFree(busy, 15, start, end)).toBe(false);
    expect(isSlotFree(busy, 15, start, end, stored)).toBe(true);
    // The link's old time no longer matches what is booked: it frees nothing.
    const old = { start: "2026-12-15T08:00:00.000Z", end: "2026-12-15T09:00:00.000Z" };
    expect(isSlotFree(busy, 15, start, end, old)).toBe(false);
  });
});

test("a guest may ask for up to eight hours, in steps, inside working hours", () => {
  expect(validateDuration(config, undefined, 480)).toBeNull();
  expect(validateDuration(config, undefined, 495)).toBe("Invalid duration");
  expect(validateDuration(config, undefined, 470)).toBe("Invalid duration");
});
