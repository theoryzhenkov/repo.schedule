import type { Config } from "./config";
import type { MeetingType } from "./meeting-types";
import type { BookingEvent, EventState } from "./ical";
import { eventSequence } from "./ical";
import type { Booking } from "./token";

export interface Rules {
  workingDays: number[];
  workingHoursStart: string;
  workingHoursEnd: string;
}

export function findType(config: Config, slug?: string): MeetingType | undefined {
  return slug ? config.schedule.meetingTypes.find((t) => t.slug === slug) : undefined;
}

/** Days and hours that apply: the type's own, else the global ones. */
export function rulesFor(config: Config, type?: MeetingType): Rules {
  const s = config.schedule;
  return {
    workingDays: type?.workingDays ?? s.workingDays,
    workingHoursStart: type?.workingHoursStart ?? s.workingHoursStart,
    workingHoursEnd: type?.workingHoursEnd ?? s.workingHoursEnd,
  };
}

/** Durations a guest may choose: the type's fixed one, else the shortest slot up to the maximum. */
export function durationRange(config: Config, type?: MeetingType) {
  if (type) return { min: type.duration, max: type.duration };
  const { slotDurations, maxDurationMinutes } = config.schedule;
  return { min: Math.min(...slotDurations), max: maxDurationMinutes };
}

export function validateDuration(
  config: Config,
  type: MeetingType | undefined,
  duration: number,
): string | null {
  const { min, max } = durationRange(config, type);
  if (
    !Number.isInteger(duration) ||
    duration < min ||
    duration > max ||
    duration % config.schedule.slotStepMinutes !== 0
  )
    return "Invalid duration";
  return null;
}

const DAY_MS = 86_400_000;
const hhmm = (s: string) => {
  const [h, m] = s.split(":").map(Number);
  return h * 60 + m;
};

/**
 * Start and end minutes of a working window. When end <= start (e.g. 10:00 to
 * 02:00, or 00:00 to 00:00 / 24:00), the window wraps past UTC midnight.
 */
export function workingSpan(rules: Pick<Rules, "workingHoursStart" | "workingHoursEnd">) {
  const start = hhmm(rules.workingHoursStart);
  const rawEnd = hhmm(rules.workingHoursEnd);
  return { start, end: rawEnd <= start ? rawEnd + 1440 : rawEnd };
}

/**
 * Whether [start, end) is a bookable window: in the future, within the
 * booking horizon, and fully covered by working hours — including wrap-around
 * shifts (e.g. 10:00–02:00) and continuous spans across consecutive working
 * days (e.g. 24-hour days). Days and hours are UTC, as in the page.
 */
export function validateWindow(
  config: Config,
  rules: Rules,
  start: Date,
  end: Date,
  now = new Date(),
): string | null {
  if (isNaN(start.getTime()) || start.getUTCSeconds() || start.getUTCMilliseconds())
    return "Invalid slot time";
  if (start.getTime() <= now.getTime()) return "Cannot book in the past.";

  const { start: winStart, end: winEnd } = workingSpan(rules);
  const startMs = start.getTime();
  const endMs = end.getTime();

  const todayMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const maxDayMs = todayMs + config.schedule.maxDaysAhead * DAY_MS;
  const startDayMs = Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate());
  const endDayMs = Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate());

  // The booking may start on any day up to maxDaysAhead, or inside the
  // wrap-around tail of maxDaysAhead itself.
  const maxTailEnd = maxDayMs + winEnd * 60_000;
  if (startDayMs > maxDayMs && startMs >= maxTailEnd) {
    return `Cannot book more than ${config.schedule.maxDaysAhead} days ahead.`;
  }

  // Merge working windows covering [startDay - 1, endDay].
  const windows: { s: number; e: number }[] = [];
  for (let dayMs = startDayMs - DAY_MS; dayMs <= endDayMs; dayMs += DAY_MS) {
    const weekday = new Date(dayMs).getUTCDay();
    if (!rules.workingDays.includes(weekday)) continue;
    const w = { s: dayMs + winStart * 60_000, e: dayMs + winEnd * 60_000 };
    const last = windows[windows.length - 1];
    if (last && w.s <= last.e) last.e = Math.max(last.e, w.e);
    else windows.push(w);
  }

  if (windows.some((w) => w.s <= startMs && endMs <= w.e)) return null;

  // Distinguish a non-working day from being outside hours on a working day.
  const startDayWorks = rules.workingDays.includes(new Date(startDayMs).getUTCDay());
  const inPrevTail =
    rules.workingDays.includes(new Date(startDayMs - DAY_MS).getUTCDay()) &&
    startMs < startDayMs - DAY_MS + winEnd * 60_000;
  if (!startDayWorks && !inPrevTail) return "Not a working day.";
  return "Outside working hours.";
}

export function bookingSummary(config: Config, booking: Booking): string {
  const title = findType(config, booking.type)?.title ?? "Meeting";
  return `${title}: ${booking.name} & ${config.schedule.ownerName}`;
}

export function bookingDescription(
  booking: Booking,
  links: { callLink?: string; manageUrl?: string } = {},
): string {
  const minutes = minutesBetween(booking.start, booking.end);
  const details = [
    `Booked by ${booking.name} (${booking.email})`,
    `Duration: ${minutes} min`,
    booking.notes ? `Notes: ${booking.notes}` : "",
  ].filter(Boolean);
  const urls = [
    links.callLink ? `Join the call: ${links.callLink}` : "",
    links.manageUrl ? `Reschedule or cancel: ${links.manageUrl}` : "",
  ].filter(Boolean);
  return [details.join("\n"), urls.join("\n")].filter(Boolean).join("\n\n");
}

export function manageUrl(
  manage: NonNullable<Config["manage"]>,
  token: string,
): string {
  return `${manage.publicUrl}/manage?t=${token}`;
}

/** SEQUENCE for an update: above the stored one, and above any earlier clock-derived one. */
export function nextSequence(current: number, now = new Date()): number {
  return Math.max(current + 1, eventSequence(now));
}

/** The booking with the times the calendar holds now, not the ones in its link. */
export function withCurrentTimes(booking: Booking, state: EventState): Booking {
  return { ...booking, start: state.start, end: state.end };
}

/** Minutes between two ISO times. */
export function minutesBetween(start: string, end: string): number {
  return (new Date(end).getTime() - new Date(start).getTime()) / 60_000;
}

/** The calendar event for a booking. */
export function bookingEvent(
  config: Config,
  booking: Booking,
  opts: {
    callLink?: string;
    manageUrl?: string;
    cancelled?: boolean;
    sequence?: number;
    agent?: "CLIENT" | "SERVER";
    now?: Date;
  } = {},
): BookingEvent {
  const cancelled = opts.cancelled ?? false;
  return {
    uid: `${booking.id}@schedule.theor.net`,
    summary: bookingSummary(config, booking),
    description: bookingDescription(booking, opts),
    start: booking.start,
    end: booking.end,
    organizer: {
      name: config.schedule.ownerName,
      email: config.stalwart.senderEmail,
    },
    attendee: { name: booking.name, email: booking.email },
    location: opts.callLink,
    sequence: opts.sequence ?? eventSequence(opts.now),
    status: cancelled ? "CANCELLED" : "CONFIRMED",
    ...(opts.agent ? { agent: opts.agent } : {}),
    reminderMinutes: cancelled ? [] : config.schedule.reminderMinutes,
  };
}
