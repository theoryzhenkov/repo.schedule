import type { Config } from "./config";
import { stalwartAuthHeader } from "./stalwart";
import {
  buildEvent,
  buildFreeBusyRequest,
  parseFreeBusy,
  scheduleStatuses,
  toICalUtc,
  type BusyPeriod,
} from "./ical";

export type { BusyPeriod };

async function freeBusyFor(
  config: Config,
  calendarUrl: string,
  timeMin: string,
  timeMax: string,
): Promise<BusyPeriod[]> {
  const body = `<?xml version="1.0" encoding="utf-8"?>
<c:free-busy-query xmlns:c="urn:ietf:params:xml:ns:caldav">
  <c:time-range start="${toICalUtc(timeMin)}" end="${toICalUtc(timeMax)}"/>
</c:free-busy-query>`;

  const res = await fetch(calendarUrl, {
    method: "REPORT",
    headers: {
      Authorization: stalwartAuthHeader(config),
      "Content-Type": "application/xml; charset=utf-8",
      Depth: "1",
    },
    body,
  });

  if (!res.ok) {
    throw new Error(
      `free-busy-query on ${calendarUrl} failed: ${res.status} ${await res.text()}`,
    );
  }
  return parseFreeBusy(await res.text());
}

/**
 * The owner's busy time, asked of the server through the schedule outbox.
 * The app account cannot read the owner's calendars, but free/busy lookups
 * are open to every account on the server.
 */
async function ownerFreeBusy(
  config: Config,
  timeMin: string,
  timeMax: string,
): Promise<BusyPeriod[]> {
  const organizer = config.stalwart.senderEmail;
  const owner = config.schedule.ownerEmail;
  const res = await fetch(config.stalwart.outboxUrl, {
    method: "POST",
    headers: {
      Authorization: stalwartAuthHeader(config),
      "Content-Type": "text/calendar; charset=utf-8",
      Originator: `mailto:${organizer}`,
      Recipient: `mailto:${owner}`,
    },
    body: buildFreeBusyRequest({
      uid: `${crypto.randomUUID()}@schedule.theor.net`,
      start: timeMin,
      end: timeMax,
      organizer,
      attendee: owner,
    }),
  });
  const xml = await res.text();
  if (!res.ok) {
    throw new Error(`free/busy request failed: ${res.status} ${xml}`);
  }
  // A failed lookup still answers 200 with an empty period list; treating
  // that as "free" would double-book, so every recipient must succeed.
  const statuses = scheduleStatuses(xml);
  if (statuses.length === 0 || statuses.some((s) => !s.startsWith("2."))) {
    throw new Error(`free/busy request refused: ${statuses.join(", ") || xml}`);
  }
  return parseFreeBusy(xml);
}

/**
 * Busy periods of the owner plus every configured busy calendar of the app
 * account, which holds the bookings it made.
 */
export async function getFreeBusy(
  config: Config,
  timeMin: string,
  timeMax: string,
): Promise<BusyPeriod[]> {
  const periods = await Promise.all([
    ownerFreeBusy(config, timeMin, timeMax),
    ...config.stalwart.busyCalendarUrls.map((url) =>
      freeBusyFor(config, url, timeMin, timeMax),
    ),
  ]);
  return periods.flat();
}

export interface CreateEventParams {
  summary: string;
  description: string;
  startTime: string;
  endTime: string;
  attendeeName: string;
  attendeeEmail: string;
}

/**
 * Store the booking in the app account's calendar, organized by it, with
 * the owner and the guest as attendees. Stalwart then puts the invitation
 * in the owner's calendar and Inbox, and emails the guest theirs.
 */
export async function createEvent(
  config: Config,
  params: CreateEventParams,
): Promise<void> {
  const id = crypto.randomUUID();
  const ics = buildEvent({
    uid: `${id}@schedule.theor.net`,
    summary: params.summary,
    description: params.description,
    start: params.startTime,
    end: params.endTime,
    organizer: {
      name: config.schedule.ownerName,
      email: config.stalwart.senderEmail,
    },
    attendees: [
      { name: config.schedule.ownerName, email: config.schedule.ownerEmail },
      { name: params.attendeeName, email: params.attendeeEmail },
    ],
  });

  const url = new URL(`${id}.ics`, config.stalwart.calendarUrl);
  const res = await fetch(url, {
    method: "PUT",
    headers: {
      Authorization: stalwartAuthHeader(config),
      "Content-Type": "text/calendar; charset=utf-8",
      "If-None-Match": "*",
    },
    body: ics,
  });

  if (!res.ok) {
    throw new Error(`Create event failed: ${res.status} ${await res.text()}`);
  }
}
