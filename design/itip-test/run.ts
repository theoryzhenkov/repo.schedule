// Local check of the "our email is the invitation" route against Stalwart
// 1.2.4 (the version on tars). Not part of `bun test`: it needs a running
// server, set up by design/itip-test/setup.sh.
//
//   bun design/itip-test/run.ts
//
// Organizer theo@test.local, guest maya@test.local: two accounts on one
// server. To Theo's account the guest is not local, so Stalwart treats her as
// it would treat a Gmail address, but her copy can be read back.
import { buildEvent, eventSequence } from "../../src/ical";

const BASE = process.env.STW_URL ?? "http://127.0.0.1:18081";
// Test accounts log in with their own password: "pw-<local part>-itip-test" (plan.json).
const as = (account: string) =>
  "Basic " + Buffer.from(`${account}:pw-${account.split("@")[0]}-itip-test`).toString("base64");
const THEO = "theo@test.local", MAYA = "maya@test.local";
const results: { name: string; ok: boolean; detail: string }[] = [];
const check = (name: string, ok: boolean, detail = "") => {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`);
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/* ---------------- JMAP ---------------- */
async function jmap(account: string, calls: any[], using = ["urn:ietf:params:jmap:core", "urn:ietf:params:jmap:mail", "urn:ietf:params:jmap:submission"]) {
  const res = await fetch(`${BASE}/jmap/`, {
    method: "POST",
    headers: { Authorization: as(account), "Content-Type": "application/json" },
    body: JSON.stringify({ using, methodCalls: calls }),
  });
  if (!res.ok) throw new Error(`JMAP ${res.status}: ${await res.text()}`);
  const out = (await res.json()).methodResponses as any[];
  for (const [n, a] of out) if (n === "error") throw new Error("JMAP error " + JSON.stringify(a));
  return out;
}
async function session(account: string) {
  const res = await fetch(`${BASE}/jmap/session`, { headers: { Authorization: as(account) } });
  const s = await res.json();
  return s.primaryAccounts["urn:ietf:params:jmap:mail"] ?? Object.keys(s.accounts)[0];
}
async function inboxCount(account: string, accountId: string) {
  const [[, q]] = await jmap(account, [["Email/query", { accountId, filter: {} }, "q"]]);
  return q.ids.length as number;
}

/** Submit a raw RFC 5322 message from `account` (as the app would, by JMAP). */
async function submit(account: string, accountId: string, raw: string, to: string, from: string) {
  const [[, idents], [, boxes]] = await jmap(account, [
    ["Identity/get", { accountId }, "i"],
    ["Mailbox/query", { accountId, filter: { role: "sent" } }, "m"],
  ]);
  const identityId = idents.list.find((x: any) => x.email === from)?.id ?? idents.list[0].id;
  const mailboxId = boxes.ids[0];
  // Upload the raw message as a blob, import it into Sent, then submit it.
  const up = await fetch(`${BASE}/jmap/upload/${accountId}/`, {
    method: "POST", headers: { Authorization: as(account), "Content-Type": "message/rfc822" }, body: raw,
  });
  const { blobId } = await up.json();
  const [[, imp], [, sub]] = await jmap(account, [
    ["Email/import", { accountId, emails: { m: { blobId, mailboxIds: { [mailboxId]: true }, keywords: { $seen: true } } } }, "imp"],
    ["EmailSubmission/set", { accountId, create: { s: { identityId, emailId: "#m", envelope: { mailFrom: { email: from }, rcptTo: [{ email: to }] } } } }, "sub"],
  ]);
  if (imp.notCreated) throw new Error("import: " + JSON.stringify(imp.notCreated));
  if (sub.notCreated) throw new Error("submit: " + JSON.stringify(sub.notCreated));
}

/* ---------------- CalDAV ---------------- */
// Calendar homes are addressed by the full email (/dav/cal/theo%40test.local/).
const calUrl = (user: string) => `${BASE}/dav/cal/${user}%40test.local/default/`;
async function put(account: string, user: string, id: string, ics: string, mode: "create" | "update") {
  const res = await fetch(calUrl(user) + id + ".ics", {
    method: "PUT",
    headers: { Authorization: as(account), "Content-Type": "text/calendar; charset=utf-8", ...(mode === "create" ? { "If-None-Match": "*" } : { "If-Match": "*" }) },
    body: ics,
  });
  if (!res.ok) throw new Error(`PUT ${res.status}: ${await res.text()}`);
}
async function get(account: string, user: string, id: string) {
  const res = await fetch(calUrl(user) + id + ".ics", { headers: { Authorization: as(account) } });
  return res.ok ? await res.text() : null;
}
/** Every event in a calendar with this UID (body text). */
async function findByUid(account: string, user: string, uid: string): Promise<string[]> {
  const body = `<?xml version="1.0" encoding="utf-8"?>
<c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">
  <d:prop><c:calendar-data/></d:prop>
  <c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT">
    <c:prop-filter name="UID"><c:text-match collation="i;octet">${uid}</c:text-match></c:prop-filter>
  </c:comp-filter></c:comp-filter></c:filter>
</c:calendar-query>`;
  const res = await fetch(calUrl(user), { method: "REPORT", headers: { Authorization: as(account), Depth: "1", "Content-Type": "application/xml" }, body });
  const xml = await res.text();
  return [...xml.matchAll(/<(?:\w+:)?calendar-data[^>]*>([\s\S]*?)<\/(?:\w+:)?calendar-data>/g)].map((m) =>
    m[1].replace(/&#13;/g, "\r").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&"));
}
const prop = (ics: string, name: string) => ics.replace(/\r?\n[ \t]/g, "").match(new RegExp(`^${name}[;:].*$`, "m"))?.[0] ?? "";

/* ---------------- iTIP mail (prototype of the generator) ---------------- */
function itip(method: "REQUEST" | "CANCEL" | "REPLY", ev: { uid: string; start: string; end: string; seq: number; status?: string; partstat?: string }) {
  const t = (iso: string) => iso.replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  return [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//theor.net//schedule//EN", `METHOD:${method}`,
    "BEGIN:VEVENT", `UID:${ev.uid}`, `DTSTAMP:${t(new Date().toISOString())}`,
    `DTSTART:${t(ev.start)}`, `DTEND:${t(ev.end)}`, "SUMMARY:Meeting: Maya & Theo",
    `ORGANIZER;CN="Theo Ryzhenkov":mailto:${THEO}`,
    `ATTENDEE;CN="Maya Okafor";ROLE=REQ-PARTICIPANT;PARTSTAT=${ev.partstat ?? "NEEDS-ACTION"}${method === "REPLY" ? "" : ";RSVP=TRUE"}:mailto:${MAYA}`,
    `SEQUENCE:${ev.seq}`, `STATUS:${ev.status ?? "CONFIRMED"}`, "END:VEVENT", "END:VCALENDAR", "",
  ].join("\r\n");
}
function mail(from: string, to: string, subject: string, method: string, ics: string) {
  const b = "b" + Math.random().toString(36).slice(2);
  return [
    `From: <${from}>`, `To: <${to}>`, `Subject: ${subject}`, `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${crypto.randomUUID()}@test.local>`, "MIME-Version: 1.0",
    `Content-Type: multipart/alternative; boundary="${b}"`, "",
    `--${b}`, "Content-Type: text/plain; charset=utf-8", "", subject, "",
    `--${b}`, `Content-Type: text/calendar; charset=utf-8; method=${method}`, "", ics,
    `--${b}--`, "",
  ].join("\r\n");
}

/* ---------------- run ---------------- */
const theoId = await session(THEO), mayaId = await session(MAYA);
// Stalwart schedules nothing for events in the past.
const at = (days: number, time: string) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 11) + time + ":00.000Z";
const start = at(7, "16:00"), end = at(7, "16:45");
const event = (uid: string, s: string, e: string, seq: number, opts: { client: boolean; status?: "CONFIRMED" | "CANCELLED" }) => {
  let ics = buildEvent({
    uid, summary: "Meeting: Maya & Theo", description: "test", start: s, end: e,
    organizer: { name: "Theo Ryzhenkov", email: THEO }, attendee: { name: "Maya Okafor", email: MAYA },
    sequence: seq, status: opts.status,
  });
  if (opts.client) ics = ics.replace("ATTENDEE;", "ATTENDEE;SCHEDULE-AGENT=CLIENT;");
  return ics;
};

// 1. Control: a SERVER attendee gets Stalwart's own invitation.
{
  const uid = `ctl-${Date.now()}@schedule.theor.net`, before = await inboxCount(MAYA, mayaId);
  await put(THEO, "theo", "ctl", event(uid, start, end, eventSequence(), { client: false }), "create");
  await sleep(4000);
  const after = await inboxCount(MAYA, mayaId), copies = await findByUid(MAYA, "maya", uid);
  check("control: SCHEDULE-AGENT=SERVER sends Stalwart's invite", after > before || copies.length > 0, `guest mail ${before}→${after}, guest calendar copies ${copies.length}`);
}

// 2. CLIENT: Stalwart sends nothing.
const uid = `itip-${Date.now()}@schedule.theor.net`;
let seq = eventSequence();
{
  const before = await inboxCount(MAYA, mayaId);
  await put(THEO, "theo", "itip", event(uid, start, end, seq, { client: true }), "create");
  await sleep(4000);
  const after = await inboxCount(MAYA, mayaId), copies = await findByUid(MAYA, "maya", uid);
  check("CLIENT: no outbound iMIP from Stalwart", after === before && copies.length === 0, `guest mail ${before}→${after}, guest calendar copies ${copies.length}`);
}

// 3. Our REQUEST, submitted over JMAP from Theo's account, lands as an invite.
{
  await submit(THEO, theoId, mail(THEO, MAYA, "Invitation", "REQUEST", itip("REQUEST", { uid, start, end, seq })), MAYA, THEO);
  await sleep(4000);
  const copies = await findByUid(MAYA, "maya", uid);
  check("our REQUEST lands in the guest's calendar", copies.length === 1, `copies ${copies.length} ${prop(copies[0] ?? "", "DTSTART")}`);
}

// 4. A REPLY from the guest (sent as mail, like Gmail) updates PARTSTAT.
{
  await submit(MAYA, mayaId, mail(MAYA, THEO, "Accepted", "REPLY", itip("REPLY", { uid, start, end, seq, partstat: "ACCEPTED" })), THEO, MAYA);
  await sleep(4000);
  const ics = (await get(THEO, "theo", "itip")) ?? "";
  const att = prop(ics, "ATTENDEE");
  check("guest REPLY sets PARTSTAT on Theo's event", /PARTSTAT=ACCEPTED/.test(att), att);
  check("Theo's attendee keeps SCHEDULE-AGENT=CLIENT", /SCHEDULE-AGENT=CLIENT/.test(att), att);
}

// 5. Reschedule: same UID, higher SEQUENCE; no Stalwart mail, our REQUEST updates in place.
const start2 = at(8, "17:00"), end2 = at(8, "17:45");
{
  seq += 1;
  const before = await inboxCount(MAYA, mayaId);
  await put(THEO, "theo", "itip", event(uid, start2, end2, seq, { client: true }), "update");
  await sleep(3000);
  const mid = await inboxCount(MAYA, mayaId);
  await submit(THEO, theoId, mail(THEO, MAYA, "Moved", "REQUEST", itip("REQUEST", { uid, start: start2, end: end2, seq })), MAYA, THEO);
  await sleep(4000);
  const copies = await findByUid(MAYA, "maya", uid);
  check("reschedule: no Stalwart mail on update", mid === before, `guest mail ${before}→${mid}`);
  check("reschedule: guest's event moves in place", copies.length === 1 && prop(copies[0], "DTSTART").endsWith(start2.replace(/[-:]|\.000/g, "")), `copies ${copies.length} ${prop(copies[0] ?? "", "DTSTART")}`);
}

// 6. Cancel: no Stalwart mail; our CANCEL removes or cancels the guest's copy.
{
  seq += 1;
  const before = await inboxCount(MAYA, mayaId);
  await put(THEO, "theo", "itip", event(uid, start2, end2, seq, { client: true, status: "CANCELLED" }), "update");
  await sleep(3000);
  const mid = await inboxCount(MAYA, mayaId);
  await submit(THEO, theoId, mail(THEO, MAYA, "Cancelled", "CANCEL", itip("CANCEL", { uid, start: start2, end: end2, seq, status: "CANCELLED" })), MAYA, THEO);
  await sleep(4000);
  const copies = await findByUid(MAYA, "maya", uid);
  check("cancel: no Stalwart mail on update", mid === before, `guest mail ${before}→${mid}`);
  check("cancel: guest's copy removed or STATUS:CANCELLED", copies.length === 0 || /CANCELLED/.test(prop(copies[0], "STATUS")), copies.length ? prop(copies[0], "STATUS") : "removed");
}

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
