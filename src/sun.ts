// The sun's altitude, for the skies drawn in emails. The booking page has
// the same formula in public/sky.js; sun.test.ts keeps the two identical.

/** Solar altitude in degrees at `ms` (epoch) for lat/lon in degrees (NOAA approximation). */
export function sunAlt(ms: number, lat: number, lon: number): number {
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
export const light = (alt: number) => Math.min(1, Math.max(0, (alt + 10) / 35));
