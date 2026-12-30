import type { Config } from "./config";
import { gatewayFetch } from "./gateway";
import type {
  BookingEvent,
  BusyPeriod,
  EventState,
} from "./ical";

export type ScheduleAgent = "CLIENT" | "SERVER";

export type { BusyPeriod };

export interface StoredAttendee {
  name: string;
  email: string;
  /** Whether the mail server writes to this attendee; false means the app does. */
  invite: boolean;
}

export interface StoredEvent extends EventState {
  etag: string;
  attendees: StoredAttendee[];
}

/** An update hit a missing event: the owner deleted it, or it never existed. */
export class EventGoneError extends Error {
  constructor() {
    super("Event no longer exists");
  }
}

/** Who mails the guest for this event, or null if the guest is no longer an attendee. */
export function eventAgent(
  event: StoredEvent,
  email: string,
): ScheduleAgent | null {
  const attendee = event.attendees.find(
    (a) => a.email.toLowerCase() === email.toLowerCase(),
  );
  if (!attendee) return null;
  return attendee.invite ? "SERVER" : "CLIENT";
}

interface GatewayEvent {
  start: string;
  end: string;
  status: "confirmed" | "tentative" | "cancelled";
  sequence: number;
  attendees: StoredAttendee[];
}

function toStoredEvent(data: GatewayEvent, etag: string): StoredEvent {
  const status =
    data.status === "cancelled"
      ? "CANCELLED"
      : data.status === "tentative"
        ? "TENTATIVE"
        : "CONFIRMED";
  return {
    start: new Date(data.start).toISOString(),
    end: new Date(data.end).toISOString(),
    status,
    sequence: data.sequence,
    etag,
    attendees: data.attendees ?? [],
  };
}

async function busyWindowsFor(
  config: Config,
  calendar: string,
  timeMin: string,
  timeMax: string,
): Promise<BusyPeriod[]> {
  const params = new URLSearchParams({
    from: timeMin,
    to: timeMax,
    view: "windows",
  });
  const res = await gatewayFetch(
    config,
    `/v1/calendars/${encodeURIComponent(calendar)}/events?${params.toString()}`,
  );
  if (!res.ok) {
    throw new Error(
      `Gateway busy windows on ${calendar} failed: ${res.status} ${await res.text()}`,
    );
  }
  const body = (await res.json()) as { windows: BusyPeriod[] };
  return body.windows.map((w) => ({
    start: new Date(w.start).toISOString(),
    end: new Date(w.end).toISOString(),
  }));
}

/** Busy periods across every configured busy calendar. */
export async function getFreeBusy(
  config: Config,
  timeMin: string,
  timeMax: string,
): Promise<BusyPeriod[]> {
  const perCalendar = await Promise.all(
    config.gateway.busyCalendars.map((cal) =>
      busyWindowsFor(config, cal, timeMin, timeMax),
    ),
  );
  return perCalendar.flat();
}

/** The stored event's current state; throws EventGoneError on 404. */
export async function getEvent(
  config: Config,
  id: string,
): Promise<StoredEvent> {
  const cal = encodeURIComponent(config.gateway.calendar);
  const res = await gatewayFetch(
    config,
    `/v1/calendars/${cal}/events/${encodeURIComponent(id)}`,
  );
  if (res.status === 404) throw new EventGoneError();
  if (!res.ok) {
    throw new Error(`Get event failed: ${res.status} ${await res.text()}`);
  }
  const etag = res.headers.get("ETag") ?? "";
  return toStoredEvent((await res.json()) as GatewayEvent, etag);
}

/**
 * Create or update a booking event via the gateway.
 *
 * "create" uses POST with an Idempotency-Key and refuses to overwrite;
 * "update" uses PATCH with If-Match so a stale link cannot resurrect an event
 * the owner deleted (throws EventGoneError on 404).
 */
export async function putEvent(
  config: Config,
  id: string,
  event: BookingEvent,
  mode: "create" | "update",
  etag?: string,
): Promise<void> {
  const cal = encodeURIComponent(config.gateway.calendar);
  const status = event.status === "CANCELLED" ? "cancelled" : "confirmed";

  if (mode === "create") {
    const res = await gatewayFetch(config, `/v1/calendars/${cal}/events`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": `create-${id}`,
      },
      body: JSON.stringify({
        id,
        title: event.summary,
        description: event.description,
        location: event.location ?? null,
        start: event.start,
        end: event.end,
        status,
        sequence: event.sequence,
        attendees: [{ name: event.attendee.name, email: event.attendee.email }],
        invite: event.agent !== "CLIENT",
        reminders: event.reminderMinutes,
      }),
    });
    if (!res.ok) {
      throw new Error(`Create event failed: ${res.status} ${await res.text()}`);
    }
    return;
  }

  const currentEtag = etag ?? (await getEvent(config, id)).etag;
  const res = await gatewayFetch(
    config,
    `/v1/calendars/${cal}/events/${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        "If-Match": currentEtag,
      },
      body: JSON.stringify({
        title: event.summary,
        description: event.description,
        location: event.location ?? null,
        start: event.start,
        end: event.end,
        status,
        sequence: event.sequence,
        reminders: event.reminderMinutes,
      }),
    },
  );
  if (res.status === 404) throw new EventGoneError();
  if (!res.ok) {
    throw new Error(`Update event failed: ${res.status} ${await res.text()}`);
  }
}
