// Shared fixtures for tests.
import { buildEvent } from "./ical";
import { bookingEvent } from "./booking";
import type { StoredEvent } from "./calendar";
import type { Config } from "./config";
import { parseEventState } from "./ical";
import type { BookingRow } from "./store";

export const config: Config = {
  stalwart: {
    calendarUrl: "http://mail.test/dav/cal/theo/default/",
    busyCalendarUrls: ["http://mail.test/dav/cal/theo/default/"],
    jmapUrl: "http://mail.test/jmap/",
    username: "theo",
    password: "x",
    senderEmail: "theo@theor.net",
  },
  schedule: {
    ownerName: "Theo Ryzhenkov",
    ownerEmail: "theo@theor.net",
    timezone: "UTC",
    workingDays: [1, 2, 3, 4, 5],
    workingHoursStart: "10:00",
    workingHoursEnd: "22:00",
    slotDurations: [15, 30, 45, 60],
    maxDurationMinutes: 480,
    slotStepMinutes: 15,
    bufferMinutes: 15,
    maxDaysAhead: 30,
    meetingTypes: [],
    reminderMinutes: [60],
    place: { city: "Tbilisi", timeZone: "Asia/Tbilisi", lat: 41.72, lon: 44.82 },
  },
  manage: { secret: "s", publicUrl: "https://schedule.theor.net" },
  jitsi: { url: "https://meet.theor.net", appId: "theor-schedule", secret: "j" },
  stateDb: ":memory:",
  port: 0,
};

/** Before every sample booking. */
export const NOW = Date.parse("2027-01-04T09:00:00Z");

export function sampleRow(over: Partial<BookingRow["booking"]> = {}, row: Partial<BookingRow> = {}): BookingRow {
  return {
    booking: {
      id: "b1",
      name: "Maya Okafor",
      email: "maya@okafor.studio",
      start: "2027-01-05T16:00:00.000Z",
      end: "2027-01-05T16:45:00.000Z",
      room: "3f9a61c0e2b84d77a1c5e0d2",
      ...over,
    },
    guestPlace: { city: "New York", timeZone: "America/New_York", lat: 40.71, lon: -74.01 },
    sequence: 100,
    status: "CONFIRMED",
    agent: "CLIENT",
    ...row,
  };
}

/** The event as the app would have stored it, optionally edited. */
export function stored(row: BookingRow, edit: (ics: string) => string = (s) => s): StoredEvent {
  const ics = edit(buildEvent(bookingEvent(config, row.booking, { sequence: row.sequence, agent: row.agent })));
  return { ...parseEventState(ics), ics };
}
