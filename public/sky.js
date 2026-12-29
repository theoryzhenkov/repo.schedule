// Real systems the page draws with: the sun's altitude (NOAA approximation),
// Bayer ordered dither, time zones and ISO 8601 week dates.

/** Solar altitude in degrees at `ms` (epoch) for lat/lon in degrees. */
export function sunAlt(ms, lat, lon) {
  const rad = Math.PI / 180;
  const d = ms / 86400000 - 10957.5; // days since J2000.0
  const g = (357.529 + 0.98560028 * d) * rad;
  const q = 280.459 + 0.98564736 * d;
  const L = (q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * rad;
  const e = (23.439 - 0.00000036 * d) * rad;
  const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L)) / rad;
  const dec = Math.asin(Math.sin(e) * Math.sin(L));
  const gmst = (18.697374558 + 24.06570982441908 * d) % 24;
  const ha = (gmst * 15 + lon - ra) * rad;
  const la = lat * rad;
  return Math.asin(Math.sin(la) * Math.sin(dec) + Math.cos(la) * Math.cos(dec) * Math.cos(ha)) / rad;
}

/** 0 in deep twilight (sun 10° below), 1 in full day (25° up). */
export const light = (alt) => Math.min(1, Math.max(0, (alt + 10) / 35));

const BAYER8 = [
  0, 32, 8, 40, 2, 34, 10, 42, 48, 16, 56, 24, 50, 18, 58, 26,
  12, 44, 4, 36, 14, 46, 6, 38, 60, 28, 52, 20, 62, 30, 54, 22,
  3, 35, 11, 43, 1, 33, 9, 41, 51, 19, 59, 27, 49, 17, 57, 25,
  15, 47, 7, 39, 13, 45, 5, 37, 63, 31, 55, 23, 61, 29, 53, 21,
].map((v) => (v + 0.5) / 64);
const bayer = (x, y) => BAYER8[(y & 7) * 8 + (x & 7)];

/** Size a canvas to its CSS box at device resolution; returns its 2D context. */
export function fit(canvas) {
  const r = canvas.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.max(1, Math.round(r.width * dpr));
  canvas.height = Math.max(1, Math.round(r.height * dpr));
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w: r.width, h: r.height };
}

/**
 * Ordered-dither a field onto a canvas. field(u, v) returns a density in
 * [0, 1], or { v, c } to choose the colour per cell, or 0 for nothing.
 */
export function dither(canvas, field, { cell = 3, color = "#fff", keep = false } = {}) {
  const { ctx, w, h } = keep ? { ctx: canvas.getContext("2d"), w: canvas.clientWidth, h: canvas.clientHeight } : fit(canvas);
  if (!keep) ctx.clearRect(0, 0, w, h);
  const cols = Math.ceil(w / cell), rows = Math.ceil(h / cell), dot = Math.max(1, cell - 1);
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++) {
      const out = field((i + 0.5) / cols, (j + 0.5) / rows);
      if (!out) continue;
      const v = typeof out === "object" ? out.v : out;
      if (v > bayer(i, j)) {
        ctx.fillStyle = typeof out === "object" ? out.c : color;
        ctx.fillRect(i * cell, j * cell, dot, dot);
      }
    }
  return ctx;
}

export const cssVar = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

/* ---- Time zones ---- */

const fmtCache = new Map();
function fmt(tz, opts) {
  const key = tz + JSON.stringify(opts);
  if (!fmtCache.has(key)) fmtCache.set(key, new Intl.DateTimeFormat("en-GB", { timeZone: tz, ...opts }));
  return fmtCache.get(key);
}
/** "11:00" */
export const hm = (ms, tz) => fmt(tz, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(ms);
/** "Tue 22 Dec" */
export function dayLabel(ms, tz) {
  const p = Object.fromEntries(fmt(tz, { weekday: "short", day: "numeric", month: "short" }).formatToParts(ms).map((x) => [x.type, x.value]));
  return `${p.weekday} ${p.day} ${p.month}`;
}
/** "2026-12-22" in that zone */
export const localDate = (ms, tz) => fmt(tz, { year: "numeric", month: "2-digit", day: "2-digit" }).format(ms).split("/").reverse().join("-");
/** "+04:00" / "−05:00" */
export function offset(ms, tz) {
  const v = fmt(tz, { timeZoneName: "longOffset" }).formatToParts(ms).find((x) => x.type === "timeZoneName")?.value ?? "GMT";
  return v === "GMT" ? "+00:00" : v.replace("GMT", "").replace("-", "\u2212");
}
/** Hour label for an axis: "14", or "14:30" in half-hour zones. */
export function hourLabel(ms, tz) {
  const s = hm(ms, tz);
  return s.endsWith(":00") ? s.slice(0, 2) : s;
}

/** Who is where: the guest from the browser (or ?tz= override), located by the zone table. */
export function guestPlace(zones) {
  const override = new URLSearchParams(location.search).get("tz");
  const tz =
    (override && (override === "UTC" || override === "Etc/UTC" || zones[override]) ? override : null) ||
    Intl.DateTimeFormat().resolvedOptions().timeZone ||
    "UTC";
  if (tz === "UTC" || tz === "Etc/UTC") return { timeZone: "UTC", city: "UTC", lat: 51.48, lon: 0 };
  const c = zones[tz];
  if (c) return { timeZone: tz, city: tz.split("/").pop().replace(/_/g, " "), lat: c[0], lon: c[1] };
  // Unknown zone: place the sun by the UTC offset alone.
  const off = -new Date().getTimezoneOffset() / 60;
  return { timeZone: tz, city: tz.split("/").pop().replace(/_/g, " "), lat: 30, lon: off * 15, approx: true };
}

/* ---- ISO 8601 ---- */

/** [year, week, weekday 1..7] for a UTC date string. */
export function isoWeek(ds) {
  const d = new Date(ds + "T00:00:00Z");
  const wd = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - wd);
  const y0 = Date.UTC(d.getUTCFullYear(), 0, 1);
  return [d.getUTCFullYear(), Math.ceil(((d - y0) / 86400000 + 1) / 7), wd];
}
export const weekCode = (ds) => { const [y, w, d] = isoWeek(ds); return `${y}-W${String(w).padStart(2, "0")}-${d}`; };
