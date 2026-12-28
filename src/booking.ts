import type { Config } from "./config";
import type { MeetingType } from "./meeting-types";
import type { BookingEvent, EventState } from "./ical";
import { eventSequence } from "./ical";
import { validateDate } from "./availability";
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

const minuteOfDay = (d: Date) => d.getUTCHours() * 60 + d.getUTCMinutes();
const hhmm = (s: string) => {
  const [h, m] = s.split(":").map(Number);
  return h * 60 + m;
};

/**
 * Whether [start, end) is a bookable window: in the future, within the
 * booking horizon, on a working day, inside working hours. Days and hours
 * are UTC, as in the page.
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
  const dateError = validateDate(
    config,
    start.toISOString().slice(0, 10),
    rules.workingDays,
    now,
  );
  if (dateError) return dateError;
  if (start.getTime() <= now.getTime()) return "Cannot book in the past.";

  const length = (end.getTime() - start.getTime()) / 60_000;
  if (
    minuteOfDay(start) < hhmm(rules.workingHoursStart) ||
    minuteOfDay(start) + length > hhmm(rules.workingHoursEnd)
  )
    return "Outside working hours.";
  return null;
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
