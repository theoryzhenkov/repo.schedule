// Per-room branding for meet.theor.net. Jitsi fetches
// /api/meet-branding?conferenceFqn=<room> before showing its join screen and
// takes a theme and a background from the answer. For a booked room the
// background draws both skies at the call time. The room name is the only key
// and is unguessable; the answer never holds a name or an address.
import type { Place } from "./place";
import type { BookingRow } from "./store";
import { light, sunAlt } from "./sun";

const C = { bg: "#141414", ink: "#eee9dc", ink3: "#8a8579", ink4: "#4a4740", sun: "#d9c9a0", call: "#7440d8" };

/** Jitsi palette tokens; the rest of its theme derives from these. */
const PALETTE = {
  action01: C.call, hover01: "#8657e6", active01: "#5f32b8", focus01: "#a98af0",
  action01Hover: "#8657e6", action01Active: "#5f32b8",
  surface01: C.bg, surface02: "#1a1917", surface03: "#242320", surface05: "#33312d",
  ui01: "#1f1e1c", ui02: "#2b2a27", ui03: C.ink3,
  uiBackground: C.bg, textColor01: C.ink, textColor02: "#a8a293", text01: C.ink, text02: "#a8a293",
};

/** The room in Jitsi's conferenceFqn, "room" or "tenant/room". */
export function roomOf(fqn: string | null): string | null {
  const room = (fqn ?? "").split("/").pop()!.split("@")[0].toLowerCase();
  return /^[a-z0-9]{8,64}$/.test(room) ? room : null;
}

export function branding(publicUrl: string, room: string | null, row: BookingRow | null) {
  const booked = room && row?.status === "CONFIRMED";
  // The start is in the address, so a moved call gets a fresh picture.
  const art = booked ? `${publicUrl}/api/meet-sky/${room}.svg?v=${Date.parse(row.booking.start) / 60_000}` : null;
  return {
    backgroundColor: C.bg,
    customTheme: { palette: PALETTE },
    ...(art ? { premeetingBackground: `${C.bg} url("${art}")` } : {}),
  };
}

const BAYER4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v + 0.5) / 16);
const DAY = 86_400_000;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const hm = (ms: number, tz: string) =>
  new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: tz }).format(ms);
const day = (ms: number) =>
  new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(ms).replace(",", "");
const deg = (a: number) => (a < 0 ? "\u2212" : "") + Math.abs(Math.round(a)) + "\u00b0";

export interface SkyArt {
  start: number;
  end: number;
  guest: Place | null;
  owner: Place | null;
  ownerName: string;
  /** data: URL of the display face: an SVG background cannot reach page fonts. */
  font: string;
}

/**
 * The left panel's background. Jitsi sizes it cover/center on a 400px panel;
 * at 400x1400 the width governs, so the middle of the art stays at the middle
 * of the panel, where Jitsi centres its controls. Art keeps clear of it.
 */
export function skySvg({ start, end, guest, owner, ownerName, font }: SkyArt): string {
  const W = 400, H = 1400, CY = 700, P = 32, cell = 4, bandW = W - 2 * P, bandH = 60, HZ = 0.72;
  const d0 = Math.floor(start / DAY) * DAY;
  const text = (x: number, y: number, s: string, fill: string, size = 11, anchor = "start") =>
    `<text x="${x}" y="${y}" fill="${fill}" font-family="Departure Mono, ui-monospace, monospace" font-size="${size}" letter-spacing="0.4" text-anchor="${anchor}">${esc(s.toUpperCase())}</text>`;
  const name = ownerName.split(" ")[0];
  // Both people see the same picture, so the guest is "Guest", not "You".
  const people = ([["Guest", guest], [name, owner]] as const).filter((p): p is [string, Place] => p[1] !== null);

  let out = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">`;
  out += `<style>@font-face{font-family:"Departure Mono";src:url(${font}) format("woff2")}</style>`;
  out += `<rect width="${W}" height="${H}" fill="${C.bg}"/>`;
  out += text(P, CY - 412, `Call with ${name}`, C.ink3);
  out += text(P, CY - 388, `${day(start)} \u00b7 ${hm(start, "UTC")}\u2013${hm(end, "UTC")}Z`, C.ink, 15);

  let y = CY - 354;
  for (const [who, p] of people) {
    out += text(P, y, `${who} \u00b7 ${p.city}`, C.ink3, 10);
    out += text(W - P, y, `${hm(start, p.timeZone)} \u00b7 sun ${deg(sunAlt(start, p.lat, p.lon))}`, C.ink, 10, "end");
    const top = y + 8, cols = bandW / cell, rows = bandH / cell;
    let dots = "";
    for (let i = 0; i < cols; i++) {
      const alt = sunAlt(d0 + ((i + 0.5) / cols) * DAY, p.lat, p.lon);
      for (let j = 0; j < rows; j++) {
        const up = (HZ - (j + 0.5) / rows) / HZ;
        if (up <= 0) break;
        const density = up < Math.max(0, alt) / 60 ? 0.78 - up * 0.4 : light(alt) * 0.08;
        if (density > BAYER4[(j & 3) * 4 + (i & 3)]) dots += `M${P + i * cell} ${top + j * cell}h2v2h-2z`;
      }
    }
    out += `<path d="${dots}" fill="${C.sun}"/>`;
    out += `<rect x="${P}" y="${top + Math.round(bandH * HZ)}" width="${bandW}" height="1" fill="${C.ink4}"/>`;
    // The call, at least 3px wide so a 15-minute one shows.
    const x0 = ((start - d0) / DAY) * bandW, x1 = Math.min(bandW, ((end - d0) / DAY) * bandW);
    out += `<rect x="${(P + x0).toFixed(1)}" y="${top}" width="${Math.max(3, x1 - x0).toFixed(1)}" height="${bandH}" fill="${C.call}"/>`;
    y = top + bandH + 26;
  }
  if (people.length)
    out += text(P, y - 12, "00", C.ink3, 10) + text(W / 2, y - 12, "12 UTC", C.ink3, 10, "middle") + text(W - P, y - 12, "24", C.ink3, 10, "end");

  // The seal: canonical geometry, copied from @theornet/brand call.svg.
  const node = (x: number, yy: number) => `<rect x="${x}" y="${yy}" width="5.76" height="5.76" fill="${C.bg}"/>`;
  out += `<g transform="translate(${P} ${CY + 300}) scale(0.5)"><circle cx="32" cy="32" r="32" fill="${C.call}"/><path d="M43.149 20.851 L20.851 20.851 L20.851 43.149 C27.009 43.149 32 38.158 32 32 M43.149 32 L43.149 20.851" fill="none" stroke="${C.bg}" stroke-width="5.76" stroke-linejoin="bevel"/>${node(40.269, 17.971)}${node(17.971, 17.971)}${node(17.971, 40.269)}${node(40.269, 29.12)}${node(40.269, 40.269)}</g>`;
  out += text(P + 44, CY + 321, "meet.theor.net", C.ink3);
  return out + "</svg>";
}
