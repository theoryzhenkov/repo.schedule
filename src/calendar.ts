import type { Config } from "./config";
import { stalwartAuthHeader } from "./stalwart";
import {
  buildEvent,
  parseFreeBusy,
  toICalUtc,
  type BookingEvent,
  parseEventState,
  type BusyPeriod,
  type EventState,
} from "./ical";

export type { BusyPeriod };

const TIMEOUT_MS = 15_000;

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
    signal: AbortSignal.timeout(TIMEOUT_MS),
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

/** An update hit a missing event: the owner deleted it, or it never existed. */
export class EventGoneError extends Error {
  constructor() {
    super("Event no longer exists");
  }
}

export interface StoredEvent extends EventState {
  ics: string;
}

/** The stored event's current state; throws EventGoneError on 404. */
export async function getEvent(config: Config, id: string): Promise<StoredEvent> {
  const res = await fetch(new URL(`${id}.ics`, config.stalwart.calendarUrl), {
    headers: { Authorization: stalwartAuthHeader(config) },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (res.status === 404) throw new EventGoneError();
  if (!res.ok) {
    throw new Error(`Get event failed: ${res.status} ${await res.text()}`);
  }
  const ics = await res.text();
  return { ...parseEventState(ics), ics };
}

/**
 * Store a booking event at `<id>.ics` in the owner's calendar. The CalDAV
 * server (Stalwart) emails the attendee an invitation, update or
 * cancellation, unless the event's agent is CLIENT: then the app does.
 *
 * "create" refuses to overwrite; "update" refuses to create, so a stale link
 * cannot bring back an event the owner deleted (throws EventGoneError).
 */
export async function putEvent(
  config: Config,
  id: string,
  event: BookingEvent,
  mode: "create" | "update",
): Promise<void> {
  const url = new URL(`${id}.ics`, config.stalwart.calendarUrl);
  const res = await fetch(url, {
    method: "PUT",
    headers: {
      Authorization: stalwartAuthHeader(config),
      "Content-Type": "text/calendar; charset=utf-8",
      ...(mode === "create" ? { "If-None-Match": "*" } : { "If-Match": "*" }),
    },
    signal: AbortSignal.timeout(TIMEOUT_MS),
    body: buildEvent(event),
  });

  if (mode === "update" && res.status === 412) throw new EventGoneError();
  if (!res.ok) {
    throw new Error(`Put event failed: ${res.status} ${await res.text()}`);
  }
}
