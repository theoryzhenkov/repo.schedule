import type { Config } from "./config";
import { stalwartAuthHeader } from "./stalwart";
import { buildEvent, parseFreeBusy, toICalUtc, type BusyPeriod } from "./ical";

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

/** Busy periods across every configured busy calendar. */
export async function getFreeBusy(
  config: Config,
  timeMin: string,
  timeMax: string,
): Promise<BusyPeriod[]> {
  const perCalendar = await Promise.all(
    config.stalwart.busyCalendarUrls.map((url) =>
      freeBusyFor(config, url, timeMin, timeMax),
    ),
  );
  return perCalendar.flat();
}

export interface CreateEventParams {
  summary: string;
  description: string;
  startTime: string;
  endTime: string;
  attendeeName: string;
  attendeeEmail: string;
  location?: string;
}

/**
 * Store the booking in the owner's calendar. The CalDAV server (Stalwart)
 * emails the attendee an invitation because the event has an organizer
 * and an RSVP attendee.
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
    attendee: { name: params.attendeeName, email: params.attendeeEmail },
    location: params.location,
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
