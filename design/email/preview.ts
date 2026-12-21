// Render every email variant to design/build/email/*.html for screenshots.
//   bun design/email/preview.ts [publicUrl]
import { mkdirSync, writeFileSync } from "fs";
import { resolve } from "path";
import { renderMail, type MailView } from "../../src/mail-view";

const out = resolve(import.meta.dir, "..", "build", "email");
mkdirSync(out, { recursive: true });
const publicUrl = process.argv[2] ?? "http://127.0.0.1:4174";

const base: MailView = {
  kind: "booked",
  audience: "guest",
  ownerName: "Theo Ryzhenkov",
  guestName: "Maya Okafor",
  guestEmail: "maya@okafor.studio",
  start: "2026-12-22T16:00:00.000Z",
  end: "2026-12-22T16:45:00.000Z",
  owner: { city: "Tbilisi", timeZone: "Asia/Tbilisi", lat: 41.72, lon: 44.82 },
  guest: { city: "New York", timeZone: "America/New_York", lat: 40.71, lon: -74.01 },
  notes: "Want to compare notes on the Relay wakeup adapters before Q1.",
  callLink: "https://meet.theor.net/3f9a61c0e2b84d77a1c5e0d2?jwt=…",
  manageUrl: "https://schedule.theor.net/manage?t=…",
  publicUrl,
};
const moved = { previous: { start: base.start, end: base.end }, start: "2026-12-23T17:00:00.000Z", end: "2026-12-23T17:45:00.000Z" };

const variants: Record<string, MailView> = {
  "guest-booked": base,
  "guest-moved": { ...base, kind: "moved", ...moved },
  "guest-cancelled": { ...base, kind: "cancelled" },
  "guest-booked-no-tz": { ...base, guest: null },
  "owner-booked": { ...base, audience: "owner" },
  "owner-moved": { ...base, audience: "owner", kind: "moved", ...moved },
  "owner-cancelled": { ...base, audience: "owner", kind: "cancelled" },
};
for (const [name, v] of Object.entries(variants)) {
  const m = renderMail(v);
  writeFileSync(`${out}/${name}.html`, m.html);
  writeFileSync(`${out}/${name}.txt`, `Subject: ${m.subject}\n\n${m.text}\n`);
}
console.log(Object.keys(variants).length, "variants ->", out);
