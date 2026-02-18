import type { Config } from "./config";
import type { BusyPeriod } from "./calendar";

export interface Slot {
  start: string; // ISO 8601
  end: string; // ISO 8601
  display: string; // "09:00 – 09:30"
}

/**
 * Generate available slots for a given date by:
 * 1. Creating candidate slots from working hours
 * 2. Removing slots that overlap with busy periods (including buffer)
 * 3. Removing slots in the past
 */
export function computeSlots(
  config: Config,
  dateStr: string,
  busyPeriods: BusyPeriod[],
): Slot[] {
  const {
    workingHoursStart,
    workingHoursEnd,
    slotDurationMinutes,
    bufferMinutes,
    workingDays,
  } = config.schedule;

  const dayStart = new Date(`${dateStr}T${workingHoursStart}:00Z`);
  const dayEnd = new Date(`${dateStr}T${workingHoursEnd}:00Z`);
  const now = new Date();

  // Check if this day is a working day (0=Sun, 1=Mon, ...)
  if (!workingDays.includes(dayStart.getUTCDay())) {
    return [];
  }

  // Generate candidate slots
  const candidates: Slot[] = [];
  let cursor = dayStart.getTime();
  const slotMs = slotDurationMinutes * 60_000;

  while (cursor + slotMs <= dayEnd.getTime()) {
    const start = new Date(cursor);
    const end = new Date(cursor + slotMs);
    candidates.push({
      start: start.toISOString(),
      end: end.toISOString(),
      display: `${fmt(start)} – ${fmt(end)}`,
    });
    cursor += slotMs;
  }

  // Expand busy periods by buffer
  const bufferMs = bufferMinutes * 60_000;
  const expanded = busyPeriods.map((b) => ({
    start: new Date(b.start).getTime() - bufferMs,
    end: new Date(b.end).getTime() + bufferMs,
  }));

  // Filter out overlapping and past slots
  return candidates.filter((slot) => {
    const slotStart = new Date(slot.start).getTime();
    const slotEnd = new Date(slot.end).getTime();

    if (slotStart < now.getTime()) return false;

    return !expanded.some(
      (busy) => slotStart < busy.end && slotEnd > busy.start,
    );
  });
}

function fmt(d: Date): string {
  return d.toISOString().slice(11, 16);
}

/**
 * Validate that a requested date string is a valid future working day
 * within the allowed booking window.
 */
export function validateDate(config: Config, dateStr: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return "Invalid date format. Use YYYY-MM-DD.";
  }

  const date = new Date(`${dateStr}T00:00:00Z`);
  if (isNaN(date.getTime())) {
    return "Invalid date.";
  }

  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  if (date < today) {
    return "Cannot book in the past.";
  }

  const maxDate = new Date(today);
  maxDate.setUTCDate(maxDate.getUTCDate() + config.schedule.maxDaysAhead);
  if (date > maxDate) {
    return `Cannot book more than ${config.schedule.maxDaysAhead} days ahead.`;
  }

  if (!config.schedule.workingDays.includes(date.getUTCDay())) {
    return "Not a working day.";
  }

  return null;
}
