// Prejoin panel art for meet.theor.net: both skies at the call time, as an
// SVG that Jitsi shows behind its own controls (dynamic branding
// `premeetingBackground`, applied to the 400px left panel with cover/center).
// The middle of the panel is left empty: Jitsi draws the name field and the
// Join button there.
import { sunAlt, light } from "../../public/sky.js";

const BAYER4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v + 0.5) / 16);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const hm = (ms, tz) => new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: tz }).format(ms);
const day = (ms, tz) => new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: tz }).format(ms).replace(",", "");
const deg = (a) => (a < 0 ? "\u2212" : "") + Math.abs(Math.round(a)) + "\u00b0";

/**
 * @param {{ start: number, end: number, you: {city,timeZone,lat,lon}|null, theo: {city,timeZone,lat,lon}, theme?: "dark"|"light" }} o
 */
export function prejoinSvg({ start, end, you, theo, theme = "dark", font = null }) {
  // Jitsi sizes the panel background with cover/center. At 400x1400 the width
  // always governs, so the SVG's middle (CY) sits at the panel's middle, which
  // is where Jitsi centres its controls (about ±130px). Art stays outside
  // CY ± 170.
  const W = 400, H = 1400, CY = 700, P = 32, cell = 4;
  const c = theme === "dark"
    ? { bg: "#141414", ink: "#eee9dc", ink3: "#8a8579", ink4: "#4a4740", sun: "#d9c9a0", call: "#7440d8", callHi: "#a98af0" }
    : { bg: "#eee9dc", ink: "#141414", ink3: "#6f6a5f", ink4: "#b5ae9d", sun: "#a8832e", call: "#7440d8", callHi: "#7440d8" };
  const d0 = Date.UTC(new Date(start).getUTCFullYear(), new Date(start).getUTCMonth(), new Date(start).getUTCDate());
  const DAY = 86400000;
  const people = [you && ["You", you], ["Theo", theo]].filter(Boolean);
  const bandW = W - 2 * P, bandH = 60, HZ = 0.72;
  let out = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">`;
  // An SVG used as a CSS background can't reach page fonts: embed the face.
  if (font) out += `<style>@font-face{font-family:"Departure Mono";src:url(${font}) format("woff2")}</style>`;
  out += `<rect width="${W}" height="${H}" fill="${c.bg}"/>`;
  const text = (x, y, s, fill, size = 11, anchor = "start") =>
    `<text x="${x}" y="${y}" fill="${fill}" font-family="Departure Mono, ui-monospace, monospace" font-size="${size}" letter-spacing="0.4" text-anchor="${anchor}">${esc(s.toUpperCase())}</text>`;

  // Header: what this call is, in UTC (the guest's own time sits in the bands).
  out += text(P, CY - 412, "Call with Theo", c.ink3, 11);
  out += text(P, CY - 388, `${day(start, "UTC")} \u00b7 ${hm(start, "UTC")}\u2013${hm(end, "UTC")}Z`, c.ink, 15);

  let y = CY - 354;
  for (const [who, p] of people) {
    out += text(P, y, `${who} \u00b7 ${p.city}`, c.ink3, 10);
    out += text(W - P, y, `${hm(start, p.timeZone)} \u00b7 sun ${deg(sunAlt(start, p.lat, p.lon))}`, c.ink, 10, "end");
    const top = y + 8, cols = bandW / cell, rows = bandH / cell;
    let dots = "", callDots = "";
    for (let j = 0; j < rows; j++)
      for (let i = 0; i < cols; i++) {
        const u = (i + 0.5) / cols, v = (j + 0.5) / rows, t = d0 + u * DAY;
        const x = P + i * cell, yy = top + j * cell;
        if (t >= start && t < end) { callDots += `M${x} ${yy}h3v3h-3z`; continue; }
        const alt = sunAlt(t, p.lat, p.lon);
        let dens = 0;
        if (v < HZ) { const up = (HZ - v) / HZ; dens = up < Math.max(0, alt) / 60 ? 0.78 - up * 0.4 : light(alt) * 0.08; }
        if (dens > BAYER4[(j & 3) * 4 + (i & 3)]) dots += `M${x} ${yy}h2v2h-2z`;
      }
    out += `<path d="${dots}" fill="${c.sun}"/>`;
    out += `<rect x="${P}" y="${top + Math.round(bandH * HZ)}" width="${bandW}" height="1" fill="${c.ink4}"/>`;
    // The call: a violet column, at least 3px wide so a 15-minute call shows.
    const x0 = P + ((start - d0) / DAY) * bandW, x1 = P + ((end - d0) / DAY) * bandW;
    out += `<rect x="${x0.toFixed(1)}" y="${top}" width="${Math.max(3, x1 - x0).toFixed(1)}" height="${bandH}" fill="${c.call}"/>`;
    y = top + bandH + 26;
  }
  out += text(P, y - 12, "00", c.ink3, 10) + text(P + bandW / 2, y - 12, "12 UTC", c.ink3, 10, "middle") + text(W - P, y - 12, "24", c.ink3, 10, "end");

  // Foot: the seal (canonical geometry, copied from @theornet/brand call.svg) and the host.
  out += `<g transform="translate(${P} ${CY + 300}) scale(0.5)"><circle cx="32" cy="32" r="32" fill="${c.call}"/><path d="M43.149 20.851 L20.851 20.851 L20.851 43.149 C27.009 43.149 32 38.158 32 32 M43.149 32 L43.149 20.851" fill="none" stroke="${c.bg}" stroke-width="5.76" stroke-linecap="butt" stroke-linejoin="bevel"/><rect x="40.269" y="17.971" width="5.76" height="5.76" fill="${c.bg}"/><rect x="17.971" y="17.971" width="5.76" height="5.76" fill="${c.bg}"/><rect x="17.971" y="40.269" width="5.76" height="5.76" fill="${c.bg}"/><rect x="40.269" y="29.12" width="5.76" height="5.76" fill="${c.bg}"/><rect x="40.269" y="40.269" width="5.76" height="5.76" fill="${c.bg}"/></g>`;
  out += text(P + 44, CY + 321, "meet.theor.net", c.ink3, 11);
  return out + `</svg>`;
}
