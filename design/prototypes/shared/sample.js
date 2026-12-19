// Sample data shared by the prototype directions. Shapes match /api/config
// and /api/busy so the picked direction ports straight onto the real page.
export const CONFIG = {
  ownerName: "Theo Ryzhenkov",
  timezone: "UTC",
  workingDays: [1, 2, 3, 4, 5],
  workingHoursStart: "10:00",
  workingHoursEnd: "22:00",
  type: null,
  slotDurations: [15, 30, 45, 60],
  slotStepMinutes: 15,
  bufferMinutes: 15,
  minDuration: 15,
  maxDuration: 60,
  maxDaysAhead: 30,
};

export const GUEST = {
  name: "Maya Okafor",
  email: "maya@okafor.studio",
  notes: "Want to compare notes on the Relay wakeup adapters before Q1.",
};

// Fixed "now" so screenshots are reproducible: Sun 20 Dec 2026, 14:10 UTC.
export const NOW = Date.UTC(2026, 11, 20, 14, 10);

export const MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];
export const SHORT_MONTHS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
export const DAY_NAMES = ["Sun","Mon","Tue","Wed","Thu","Fri","Sat"];
export const DAYS = ["Su","Mo","Tu","We","Th","Fr","Sa"];

export const dateStr = (d) => new Date(d).toISOString().slice(0, 10);
export const addDays = (d, n) => { const r = new Date(d); r.setUTCDate(r.getUTCDate() + n); return r; };
export const todayUTC = () => { const d = new Date(NOW); d.setUTCHours(0,0,0,0); return d; };
export const hhmm = (s) => { const [h, m] = s.split(":").map(Number); return h * 60 + m; };
export const fmtMin = (m) => String(Math.floor(m / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0");

// Busy periods (already buffer-expanded, as /api/busy returns them).
const BUSY = {
  "2026-12-21": [["10:00","11:15"],["13:45","15:15"],["18:00","19:00"]],
  "2026-12-22": [["10:00","12:00"],["14:30","15:30"],["19:45","22:00"]],
  "2026-12-23": [["11:45","13:15"],["16:00","17:45"]],
  "2026-12-24": [["10:00","22:00"]],
  "2026-12-25": [["10:00","22:00"]],
  "2026-12-28": [["12:00","13:00"],["17:30","18:30"]],
  "2026-12-29": [["10:00","10:45"],["15:00","16:30"]],
  "2026-12-30": [["13:00","14:15"]],
};
export function busyFor(ds) {
  return (BUSY[ds] || []).map(([a, b]) => ({
    start: Date.parse(ds + "T" + a + ":00Z"),
    end: Date.parse(ds + "T" + b + ":00Z"),
  }));
}

/** Minutes of free, bookable time on a date (for density hints). */
export function freeMinutes(ds) {
  const d = new Date(ds + "T00:00:00Z");
  if (!CONFIG.workingDays.includes(d.getUTCDay())) return 0;
  const s = hhmm(CONFIG.workingHoursStart), e = hhmm(CONFIG.workingHoursEnd);
  let free = e - s;
  for (const b of busyFor(ds)) free -= (b.end - b.start) / 60000;
  return Math.max(0, free);
}

/** Start minutes (of day) where a `dur`-minute meeting fits. */
export function startsFor(ds, dur) {
  const s = hhmm(CONFIG.workingHoursStart), e = hhmm(CONFIG.workingHoursEnd);
  const base = Date.parse(ds + "T00:00:00Z");
  const out = [];
  for (let m = s; m + dur <= e; m += CONFIG.slotStepMinutes) {
    const a = base + m * 60000, b = a + dur * 60000;
    if (a < NOW) continue;
    if (busyFor(ds).some((x) => a < x.end && b > x.start)) continue;
    out.push(m);
  }
  return out;
}

// Selected example: Tue 22 Dec, 16:00–16:45 UTC.
export const PICK = { date: "2026-12-22", startMin: 16 * 60, duration: 45 };

/** "Tue 22 Dec" */
export const dayLabel = (ds) => { const d = new Date(ds + "T00:00:00Z"); return DAY_NAMES[d.getUTCDay()] + " " + d.getUTCDate() + " " + SHORT_MONTHS[d.getUTCMonth()]; };

/** Local-time echo for a UTC minute-of-day, in a fixed sample zone. */
export function localEcho(ds, m, tz = "Asia/Dubai") {
  const t = new Date(Date.parse(ds + "T00:00:00Z") + m * 60000);
  const s = t.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: tz });
  return s + " your time";
}

export function params() {
  const p = new URLSearchParams(location.search);
  const theme = p.get("theme") || "dark";
  document.documentElement.dataset.theme = theme;
  return { step: p.get("step") || "date", theme };
}
