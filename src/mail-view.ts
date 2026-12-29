// The app's emails in the Daylight language: both skies at the call time, the
// ISO 8601 key, the seal. Built for mail clients, not browsers:
//  - layout is tables, colours are attributes plus a <style> block;
//  - the skies are table cells, so they survive blocked images;
//  - paper ground by default, Daylight dark where the client asks for it.
import { sunAlt } from "./sun";
import type { Place } from "./place";

export type MailKind = "booked" | "moved" | "cancelled";

export interface MailView {
  kind: MailKind;
  /** Who made the change; the guest unless the owner edited their calendar. */
  by?: "guest" | "owner";
  /** Whose mail: the guest's invitation or the owner's notice. */
  audience: "guest" | "owner";
  ownerName: string;
  guestName: string;
  guestEmail: string;
  start: string; // ISO 8601
  end: string;
  /** The old time, for a moved call. */
  previous?: { start: string; end: string };
  owner: Place | null;
  /** From the guest's browser at booking time; null if unknown. */
  guest: Place | null;
  notes?: string;
  callLink?: string;
  manageUrl?: string;
  /** https://schedule.theor.net — for the seal image, fonts and the booking link. */
  publicUrl: string;
}

export interface RenderedMail {
  subject: string;
  text: string;
  html: string;
}

const DAY = 86_400_000;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

function fmt(ms: number, tz: string, opts: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: tz, ...opts }).format(ms);
}
export const hm = (ms: number, tz: string) => fmt(ms, tz, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
/** "Tue 22 Dec" */
export const dayLabel = (ms: number, tz: string) => fmt(ms, tz, { weekday: "short", day: "numeric", month: "short" }).replace(",", "");
/** "+04:00" */
export function offset(ms: number, tz: string): string {
  const v = new Intl.DateTimeFormat("en-GB", { timeZone: tz, timeZoneName: "longOffset" }).formatToParts(ms).find((p) => p.type === "timeZoneName")?.value ?? "GMT";
  return v === "GMT" ? "+00:00" : v.replace("GMT", "").replace("\u2212", "-");
}
const firstName = (name: string) => name.trim().split(/\s+/)[0] || name;

/** [year, week, weekday 1..7] for an ISO instant's UTC date. */
export function isoWeek(iso: string): [number, number, number] {
  const d = new Date(iso.slice(0, 10) + "T00:00:00Z");
  const wd = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - wd);
  const y0 = Date.UTC(d.getUTCFullYear(), 0, 1);
  return [d.getUTCFullYear(), Math.ceil(((d.getTime() - y0) / DAY + 1) / 7), wd];
}
/** 2026-W52-2T16:00Z/PT45M */
export function isoInterval(start: string, end: string): string {
  const [y, w, d] = isoWeek(start);
  const mins = Math.round((Date.parse(end) - Date.parse(start)) / 60000);
  return `${y}-W${String(w).padStart(2, "0")}-${d}T${start.slice(11, 16)}Z/PT${mins}M`;
}

/* ---------------- palette ---------------- */
// Light is the default (most clients); .dk classes switch under
// prefers-color-scheme: dark. Sky levels: s1 faint … s3 full sun.
const L = { bg: "#eee9dc", ink: "#141414", ink2: "#4c4942", ink3: "#6f6a5f", rule: "#d8d1c0", s1: "#ddd2b4", s2: "#c9b27a", s3: "#a8832e", night: "#e2dccd", call: "#1d6a35", off: "#b5ae9d" };
const D = { bg: "#141414", ink: "#eee9dc", ink2: "#b9b3a4", ink3: "#8a8579", rule: "#2b2a27", s1: "#3a3628", s2: "#8f8467", s3: "#d9c9a0", night: "#1c1b19", call: "#6fc086", off: "#4a4740" };

/* ---------------- the sky, as table cells ---------------- */
const COLS = 48; // 30 minutes each
const ROWS = 6; // 4 sky rows over the horizon, 2 below
const HZ = 4;
const BAYER2 = [0.125, 0.625, 0.875, 0.375];

function skyBand(p: Place, dayStart: number, start: number, end: number, hollow: boolean): string {
  let rows = "";
  for (let j = 0; j < ROWS; j++) {
    let cells = "";
    for (let i = 0; i < COLS; i++) {
      const a = dayStart + (i * DAY) / COLS, b = a + DAY / COLS;
      const t = a + DAY / COLS / 2;
      let cls = "";
      if (a < end && b > start) cls = hollow ? "o" : "c";
      else {
        const alt = sunAlt(t, p.lat, p.lon);
        if (j < HZ) {
          // Sky: filled up to the sun's height (60° fills the band).
          const up = (HZ - j - 0.5) / HZ;
          const reach = Math.max(0, alt) / 60;
          const v = up < reach ? 0.85 - up * 0.35 : 0;
          if (v > BAYER2[(i & 1) + 2 * (j & 1)]) cls = up < reach * 0.5 ? "s3" : "s2";
          else if (alt > -6 && (i + j) % 2 === 0) cls = "s1";
        } else if (alt < 0 && (j - HZ) / (ROWS - HZ) < -alt / 60 && (i + j) % 2 === 0) cls = "n";
      }
      const color = { "": "", s1: L.s1, s2: L.s2, s3: L.s3, n: L.night, c: L.call, o: L.off }[cls];
      cells += `<td class="${cls}"${color ? ` bgcolor="${color}"` : ""} style="height:7px;font-size:0;line-height:0${j === HZ - 1 ? `;border-bottom:1px solid ${L.ink3}` : ""}">&nbsp;</td>`;
    }
    rows += `<tr>${cells}</tr>`;
  }
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="table-layout:fixed;border-collapse:collapse">${rows}</table>`;
}

function skies(v: MailView, start: number, end: number, viewer: "guest" | "owner"): string {
  const dayStart = Date.parse(new Date(start).toISOString().slice(0, 10) + "T00:00:00Z");
  const windowStart =
    end > dayStart + DAY
      ? Math.floor((start - 6 * 3600_000) / 3600_000) * 3600_000
      : dayStart;
  const hollow = v.kind === "cancelled";
  const people = (viewer === "guest" ? [["You", v.guest], [firstName(v.ownerName), v.owner]] : [["You", v.owner], [firstName(v.guestName), v.guest]]) as [string, Place | null][];
  let out = "";
  for (const [who, p] of people) {
    if (!p) continue;
    const alt = sunAlt(start, p.lat, p.lon);
    out += `<tr><td class="mono t3" style="padding:16px 0 6px;font-size:11px;color:${L.ink3}">${esc(who.toUpperCase())} &middot; <span class="t1" style="color:${L.ink}">${esc(p.city.toUpperCase())}</span></td>
      <td class="mono t3" align="right" style="padding:16px 0 6px;font-size:11px;color:${L.ink3}"><span class="t1" style="color:${L.ink}">${hm(start, p.timeZone)}</span> &middot; SUN ${alt < 0 ? "&minus;" : ""}${Math.abs(Math.round(alt))}&deg;</td></tr>
      <tr><td colspan="2">${skyBand(p, windowStart, start, end, hollow)}</td></tr>`;
  }
  if (!out) return "";
  const leftLabel = `${hm(windowStart, "UTC").slice(0, 2)} UTC`;
  const rightLabel = windowStart === dayStart ? "24" : hm(windowStart + DAY, "UTC").slice(0, 2);
  out += `<tr><td class="mono t3" style="padding-top:6px;font-size:10px;color:${L.ink3}">${leftLabel}</td><td class="mono t3" align="right" style="padding-top:6px;font-size:10px;color:${L.ink3}">${rightLabel}</td></tr>`;
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${out}</table>`;
}

/** The ISO 8601 interval, then its key as a small two-column legend. */
function isoKey(start: string, end: string): string {
  const [y, w, d] = isoWeek(start);
  const mins = Math.round((Date.parse(end) - Date.parse(start)) / 60000);
  const weekday = new Intl.DateTimeFormat("en-GB", { weekday: "long", timeZone: "UTC" }).format(Date.parse(start));
  const key: [string, string][] = [
    [String(y), "year"],
    [`W${String(w).padStart(2, "0")}`, `ISO week ${w}`],
    [String(d), weekday],
    [`T${start.slice(11, 16)}Z`, "start, UTC"],
    [`PT${mins}M`, `${mins} minutes`],
  ];
  const rows = key
    .map(([c, k]) => `<tr><td class="mono t1" style="font-size:11px;color:${L.ink};padding:2px 14px 2px 0;white-space:nowrap">${esc(c)}</td><td class="mono t3" style="font-size:11px;color:${L.ink3};padding:2px 0">${esc(k.toUpperCase())}</td></tr>`)
    .join("");
  return `<p class="mono t1" style="margin:20px 0 0;font-size:16px;letter-spacing:.02em;color:${L.ink}">${esc(isoInterval(start, end))}</p>
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin-top:8px">${rows}</table>`;
}

const button = (href: string, label: string) =>
  `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin-top:28px"><tr><td class="btn" bgcolor="${L.call}" style="background:${L.call}">
    <a href="${esc(href)}" class="mono" style="display:inline-block;padding:15px 24px;font-size:13px;letter-spacing:.06em;color:#eee9dc;text-decoration:none">${esc(label)} &rarr;</a></td></tr></table>`;
const link = (href: string, label: string) => `<a href="${esc(href)}" class="t1" style="color:${L.ink};text-decoration:underline;text-underline-offset:3px">${esc(label)}</a>`;

/* ---------------- copy ---------------- */
function words(v: MailView) {
  const s = Date.parse(v.start), e = Date.parse(v.end);
  const owner = firstName(v.ownerName), guest = firstName(v.guestName);
  const viewerPlace = v.audience === "guest" ? v.guest : v.owner;
  const tz = viewerPlace?.timeZone ?? "UTC";
  const whenLabel = viewerPlace ? "your time" : "UTC";
  const endDay = dayLabel(e - 1, tz);
  const when =
    dayLabel(s, tz) === endDay
      ? `${dayLabel(s, tz)}, ${hm(s, tz)}\u2013${hm(e, tz)}`
      : `${dayLabel(s, tz)}, ${hm(s, tz)} \u2013 ${endDay}, ${hm(e, tz)}`;
  const other = v.audience === "guest" ? v.owner : v.guest;
  const otherName = v.audience === "guest" ? owner : guest;
  const otherLine = other ? `${hm(s, other.timeZone)} for ${otherName} in ${other.city}` : `${hm(s, "UTC")}\u2013${hm(e, "UTC")} UTC`;
  const was = v.previous ? `${dayLabel(Date.parse(v.previous.start), tz)}, ${hm(Date.parse(v.previous.start), tz)}` : "";
  const title = { booked: "Booked.", moved: "Moved.", cancelled: "Cancelled." }[v.kind];
  let subject: string, lede: string;
  if (v.audience === "guest") {
    subject = {
      booked: `Booked: call with ${owner}, ${dayLabel(s, tz)} ${hm(s, tz)}`,
      moved: `Moved: call with ${owner}, now ${dayLabel(s, tz)} ${hm(s, tz)}`,
      cancelled: `Cancelled: call with ${owner}, ${dayLabel(s, tz)} ${hm(s, tz)}`,
    }[v.kind];
    lede = {
      booked: `Your call with ${v.ownerName} is in your calendar. Join with the link below when it's time.`,
      moved: v.by === "owner" ? `${v.ownerName} moved your call. Your calendar is updated. If the new time doesn't work, pick another with the link below.` : `Your call with ${v.ownerName} has moved. Your calendar is updated.`,
      cancelled: v.by === "owner" ? `${v.ownerName} cancelled your call. It's gone from your calendar.` : `Your call with ${v.ownerName} is off. It's gone from your calendar.`,
    }[v.kind];
  } else {
    subject = { booked: `New booking: ${v.guestName}`, moved: `Moved: ${v.guestName}`, cancelled: `Cancelled: ${v.guestName}` }[v.kind];
    lede = {
      booked: `${v.guestName} (${v.guestEmail}) booked a call.`,
      moved: `${v.guestName} (${v.guestEmail}) moved the call.`,
      cancelled: `${v.guestName} (${v.guestEmail}) cancelled the call.`,
    }[v.kind];
  }
  return { s, e, tz, when, whenLabel, otherLine, was, title, subject, lede };
}

/* ---------------- render ---------------- */
export function renderMail(v: MailView): RenderedMail {
  const w = words(v);
  const iso = isoInterval(v.start, v.end);
  const cancelled = v.kind === "cancelled";

  const text = [
    w.title.toUpperCase(),
    "",
    `${w.when} ${w.whenLabel}${cancelled ? " (cancelled)" : ""}`,
    w.otherLine,
    iso,
    ...(v.previous ? [`Was: ${w.was}`] : []),
    "",
    w.lede,
    ...(v.notes ? ["", `You agreed to talk about: ${v.notes}`] : []),
    ...(!cancelled && v.callLink ? ["", `Join the call: ${v.callLink}`] : []),
    ...(!cancelled && v.manageUrl && v.audience === "guest" ? [`Reschedule or cancel: ${v.manageUrl}`] : []),
    ...(cancelled && v.audience === "guest" ? ["", `Book a new time: ${v.publicUrl}`] : []),
    "",
    "--",
    "theor.net",
  ].join("\n");

  const preheader = `${w.when} ${w.whenLabel}${cancelled ? ", cancelled" : v.callLink ? ", call link inside" : ""}`;
  const actions = cancelled
    ? v.audience === "guest" ? `<p style="margin:28px 0 0;font-size:16px">${link(v.publicUrl, "Book a new time")}</p>` : ""
    : (v.callLink ? button(v.callLink, "Join the call") : "") +
      (v.manageUrl && v.audience === "guest" ? `<p style="margin:18px 0 0;font-size:15px">${link(v.manageUrl, "Reschedule or cancel")}</p>` : "");

  const html = `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark">
<title>${esc(w.subject)}</title>
<style>
@font-face{font-family:"Departure Mono";src:url(${esc(v.publicUrl)}/fonts/departure-mono-latin-400-normal.woff2) format("woff2")}
body{margin:0;padding:0;background:${L.bg}}
.mono{font-family:"Departure Mono",ui-monospace,Menlo,Consolas,monospace;text-transform:uppercase}
.sans{font-family:"Instrument Sans",-apple-system,"Segoe UI",Helvetica,Arial,sans-serif}
@media (prefers-color-scheme: dark){
  body,.bg{background:${D.bg}!important}
  .t1{color:${D.ink}!important}.t2{color:${D.ink2}!important}.t3{color:${D.ink3}!important}
  .hd{color:${D.call}!important}.off{color:${D.ink3}!important}
  .kb{border-color:${D.ink3}!important}.rule{border-color:${D.rule}!important}
  .s1{background:${D.s1}!important}.s2{background:${D.s2}!important}.s3{background:${D.s3}!important}
  .n{background:${D.night}!important}.c{background:${D.call}!important}.o{background:${D.off}!important}
}
@media (max-width:620px){.pad{padding:28px 20px!important}.h1{font-size:44px!important}.when{font-size:22px!important}}
</style></head>
<body class="bg" style="margin:0;padding:0;background:${L.bg}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(preheader)}</div>
<table role="presentation" class="bg" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${L.bg}" style="background:${L.bg}"><tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px"><tr><td class="pad sans" style="padding:40px 32px;font-family:'Instrument Sans',-apple-system,'Segoe UI',Helvetica,Arial,sans-serif;color:${L.ink}">

<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
  <td width="36" style="width:36px">
    <!-- The seal as a cell background: with images blocked the cell is simply
         empty, where an <img> shows a broken-image icon in many clients. -->
    <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td width="28" height="28" background="${esc(v.publicUrl)}/apple-touch-icon.png" title="theor.net schedule" style="width:28px;height:28px;font-size:0;line-height:0;background-image:url(${esc(v.publicUrl)}/apple-touch-icon.png);background-size:28px 28px;background-repeat:no-repeat">&nbsp;</td></tr></table>
  </td>
  <td class="mono t2" style="font-size:12px;color:${L.ink2}">Schedule</td>
  <td class="mono t3" align="right" style="font-size:11px;color:${L.ink3}">${v.audience === "guest" ? `with ${esc(firstName(v.ownerName))}` : esc(v.guestName)}</td>
</tr></table>

<h1 class="mono h1 ${cancelled ? "off" : "hd"}" style="margin:44px 0 0;font-weight:400;font-size:64px;line-height:1;letter-spacing:.01em;color:${cancelled ? L.ink3 : L.call}">${w.title}</h1>
<p class="when ${cancelled ? "t3" : "t1"}" style="margin:22px 0 0;font-size:28px;line-height:1.25;font-weight:500;color:${cancelled ? L.ink3 : L.ink}"><span${cancelled ? ' style="text-decoration:line-through"' : ""}>${esc(w.when)}</span> <span class="t3" style="font-size:13px;font-weight:400;color:${L.ink3}">${esc(w.whenLabel)}</span></p>
${v.previous ? `<p class="t3" style="margin:6px 0 0;font-size:14px;color:${L.ink3}">Was <span style="text-decoration:line-through">${esc(w.was)}</span></p>` : ""}
${isoKey(v.start, v.end)}
<p class="t2" style="margin:26px 0 0;font-size:16px;line-height:1.5;color:${L.ink2}">${esc(w.lede)}${!cancelled ? ` ${esc(w.otherLine)}.` : ""}</p>
${v.notes ? `<p class="t2" style="margin:12px 0 0;font-size:16px;line-height:1.5;color:${L.ink2}">You agreed to talk about &ldquo;${esc(v.notes)}&rdquo;.</p>` : ""}
${actions}

<div style="margin-top:36px">${skies(v, w.s, w.e, v.audience)}</div>

<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:40px"><tr>
  <td class="mono t3 rule" style="padding-top:14px;border-top:1px solid ${L.rule};font-size:11px;color:${L.ink3}"><a href="https://theor.net" class="t3" style="color:${L.ink3};text-decoration:none">theor.net</a></td>
</tr></table>

</td></tr></table>
</td></tr></table>
</body></html>`;

  return { subject: w.subject, text, html };
}
