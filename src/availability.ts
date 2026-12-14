import type { Config } from "./config";
import type { BusyPeriod } from "./calendar";

export interface MergedBusyPeriod {
  start: string; // ISO 8601
  end: string; // ISO 8601
}

/**
 * Expand busy periods by buffer, sort by start time, then merge overlapping intervals.
 */
export function expandAndMergeBusy(
  busyPeriods: BusyPeriod[],
  bufferMinutes: number,
): MergedBusyPeriod[] {
  const bufferMs = bufferMinutes * 60_000;

  const expanded = busyPeriods
    .map((b) => ({
      start: new Date(b.start).getTime() - bufferMs,
      end: new Date(b.end).getTime() + bufferMs,
    }))
    .sort((a, b) => a.start - b.start);

  if (expanded.length === 0) return [];

  const merged: { start: number; end: number }[] = [expanded[0]];
  for (let i = 1; i < expanded.length; i++) {
    const last = merged[merged.length - 1];
    const cur = expanded[i];
    if (cur.start <= last.end) {
      last.end = Math.max(last.end, cur.end);
    } else {
      merged.push(cur);
    }
  }

  return merged.map((m) => ({
    start: new Date(m.start).toISOString(),
    end: new Date(m.end).toISOString(),
  }));
}

/** Remove `own` from the busy periods, keeping what lies on either side. */
export function subtractInterval(
  busy: BusyPeriod[],
  own: { start: string; end: string },
): BusyPeriod[] {
  const ownStart = new Date(own.start).getTime();
  const ownEnd = new Date(own.end).getTime();
  return busy.flatMap((b) => {
    const start = new Date(b.start).getTime();
    const end = new Date(b.end).getTime();
    if (end <= ownStart || start >= ownEnd) return [b];
    const rest: BusyPeriod[] = [];
    if (start < ownStart)
      rest.push({ start: b.start, end: new Date(ownStart).toISOString() });
    if (end > ownEnd)
      rest.push({ start: new Date(ownEnd).toISOString(), end: b.end });
    return rest;
  });
}

/**
 * Whether [start, end) is clear of the busy periods, each widened by the
 * buffer. `ignore` is a booking's own interval when it is being moved.
 */
export function isSlotFree(
  busy: BusyPeriod[],
  bufferMinutes: number,
  start: Date,
  end: Date,
  ignore?: { start: string; end: string },
): boolean {
  const merged = expandAndMergeBusy(
    ignore ? subtractInterval(busy, ignore) : busy,
    bufferMinutes,
  );
  return !merged.some(
    (b) =>
      start.getTime() < new Date(b.end).getTime() &&
      end.getTime() > new Date(b.start).getTime(),
  );
}

export function validateDate(
  config: Config,
  dateStr: string,
  workingDays = config.schedule.workingDays,
  now = new Date(),
): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return "Invalid date format. Use YYYY-MM-DD.";
  }

  const date = new Date(`${dateStr}T00:00:00Z`);
  if (isNaN(date.getTime())) {
    return "Invalid date.";
  }

  const today = new Date(now);
  today.setUTCHours(0, 0, 0, 0);
  if (date < today) {
    return "Cannot book in the past.";
  }

  const maxDate = new Date(today);
  maxDate.setUTCDate(maxDate.getUTCDate() + config.schedule.maxDaysAhead);
  if (date > maxDate) {
    return `Cannot book more than ${config.schedule.maxDaysAhead} days ahead.`;
  }

  if (!workingDays.includes(date.getUTCDay())) {
    return "Not a working day.";
  }

  return null;
}
