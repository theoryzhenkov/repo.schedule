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
