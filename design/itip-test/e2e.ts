// The whole app against a real Stalwart 1.2.4 (start it with setup.sh): books,
// moves and cancels over HTTP, edits the calendar as the owner would, and
// counts what lands in the guest's mailbox. The app logs in with a password
// limited to permissions.json, the list tars grants it.
//   APP_PASSWORD=app_… bun design/itip-test/e2e.ts
import { rmSync } from "fs";
import { resolve } from "path";

const BASE = "http://127.0.0.1:18081", APP = "http://127.0.0.1:4181", DB = "/tmp/stw-itip/state.sqlite";
const THEO = "theo@test.local", MAYA = "maya@test.local";
const auth = (a: string) => "Basic " + Buffer.from(`${a}:pw-${a.split("@")[0]}-itip-test`).toString("base64");
const calUrl = (a: string) => `${BASE}/dav/cal/${encodeURIComponent(a)}/default/`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : "  — " + JSON.stringify(detail)}`);
};

/* ---- the app ---- */
let app: Bun.Subprocess | null = null;
async function stop() {
  app?.kill("SIGTERM");
  await app?.exited;
  app = null;
}
/** (Re)start the app; its first calendar check runs a second later. */
async function start(state = true) {
  await stop();
  app = Bun.spawn(["bun", "src/index.ts"], {
    cwd: resolve(import.meta.dir, "../.."),
    stdout: Bun.file("/tmp/stw-itip/app.log"),
    stderr: "inherit",
    env: {
      PATH: process.env.PATH!, STATE_DB: state ? DB : "", PORT: "4181",
      STALWART_CALDAV_URL: calUrl(THEO), STALWART_JMAP_URL: `${BASE}/jmap/`,
      STALWART_USERNAME: THEO, STALWART_PASSWORD: process.env.APP_PASSWORD!, STALWART_SENDER_EMAIL: THEO,
      OWNER_NAME: "Theo Ryzhenkov", OWNER_EMAIL: THEO, OWNER_TIMEZONE: "Asia/Tbilisi",
      WORKING_DAYS: "0,1,2,3,4,5,6", WORKING_HOURS_START: "10:00", WORKING_HOURS_END: "22:00",
      BOOKING_TOKEN_SECRET: "t", PUBLIC_URL: APP,
      JITSI_URL: "https://meet.theor.net", JITSI_APP_ID: "x", JITSI_JWT_SECRET: "x",
    },
  });
  for (let i = 0; i < 50 && !(await fetch(`${APP}/api/config`).then((r) => r.ok, () => false)); i++) await sleep(100);
}
/** Restart and let the calendar check and its mail finish. */
const recheck = async () => { await start(); await sleep(5000); };
const post = async (path: string, body: object) => {
  const res = await fetch(APP + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json();
  if (!res.ok) throw new Error(`${path}: ${res.status} ${JSON.stringify(data)}`);
  return data;
};
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const book = (n: number, time: string) => post("/api/book", { slot: `${day(n)}T${time}:00Z`, duration: 45, name: "Maya Okafor", email: MAYA, notes: "e2e", timeZone: "America/New_York" });
const tokenOf = (url: string) => new URL(url).searchParams.get("t")!;
const idOf = (token: string) => JSON.parse(Buffer.from(token.split(".")[0], "base64url").toString()).id as string;

/* ---- the mailboxes and calendars ---- */
async function inbox(who: string): Promise<any[]> {
  const h = { Authorization: auth(who), "Content-Type": "application/json" };
  const s = await (await fetch(`${BASE}/jmap/session`, { headers: h })).json();
  const accountId = Object.keys(s.accounts)[0];
  const res = await (await fetch(`${BASE}/jmap/`, { method: "POST", headers: h, body: JSON.stringify({
    using: ["urn:ietf:params:jmap:core", "urn:ietf:params:jmap:mail"],
    methodCalls: [
      ["Mailbox/query", { accountId, filter: { role: "inbox" } }, "m"],
      ["Email/query", { accountId, sort: [{ property: "receivedAt", isAscending: true }] }, "q"],
      ["Email/get", { accountId, "#ids": { resultOf: "q", name: "Email/query", path: "/ids" }, properties: ["id", "mailboxIds", "subject", "from", "replyTo", "textBody", "htmlBody", "attachments", "bodyValues"], fetchAllBodyValues: true }, "g"],
    ] }) })).json();
  const box = res.methodResponses[0][1].ids[0];
  return res.methodResponses[2][1].list.filter((m: any) => m.mailboxIds[box]);
}
/** What reached Maya while `fn` ran. */
async function mailDuring(fn: () => Promise<unknown>) {
  const seen = new Set((await inbox(MAYA)).map((m) => m.id));
  await fn();
  await sleep(4000);
  return (await inbox(MAYA)).filter((m) => !seen.has(m.id));
}
const event = async (id: string) => (await fetch(`${calUrl(THEO)}${id}.ics`, { headers: { Authorization: auth(THEO) } })).text();
/** Save an event the way the owner's calendar app would. */
async function ownerEdit(id: string, edit: (ics: string) => string) {
  const res = await fetch(`${calUrl(THEO)}${id}.ics`, { method: "PUT", headers: { Authorization: auth(THEO), "Content-Type": "text/calendar" }, body: edit(await event(id)) });
  if (!res.ok) throw new Error(`owner PUT ${res.status} ${await res.text()}`);
}
const ownerDelete = (id: string) => fetch(`${calUrl(THEO)}${id}.ics`, { method: "DELETE", headers: { Authorization: auth(THEO) } });
const compact = (d: string, t: string) => `${d}T${t}00Z`.replace(/[-:]/g, "");
const moveTo = (d: string, from: string, to: string) => (ics: string) =>
  ics.replace(/^DTSTART:.*$/m, `DTSTART:${compact(d, from)}`).replace(/^DTEND:.*$/m, `DTEND:${compact(d, to)}`).replace(/^SEQUENCE:(\d+)/m, (_, n) => `SEQUENCE:${+n + 1}`);
async function guestCopy(id: string): Promise<string> {
  const body = `<c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop><c:calendar-data/></d:prop><c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT"><c:prop-filter name="UID"><c:text-match collation="i;octet">${id}@schedule.theor.net</c:text-match></c:prop-filter></c:comp-filter></c:comp-filter></c:filter></c:calendar-query>`;
  return (await fetch(calUrl(MAYA), { method: "REPORT", headers: { Authorization: auth(MAYA), Depth: "1", "Content-Type": "application/xml" }, body })).text();
}

/* ---- run ---- */
try {
  rmSync(DB, { force: true });
  await start();

  let token = "", id = "";
  let got = await mailDuring(async () => { token = tokenOf((await book(5, "16:00")).manageUrl); });
  id = idOf(token);
  check("book: the guest gets one email, ours", got.length === 1 && got[0].subject.startsWith("Booked: call with Theo"), got.map((m) => m.subject));
  check("book: it has our HTML and an invite.ics", Object.values(got[0]?.bodyValues ?? {}).some((b: any) => b.value.includes("<table")) && got[0]?.attachments?.some((a: any) => a.name === "invite.ics"), got[0]?.attachments);
  check("book: the call is in the guest's calendar", (await guestCopy(id)).includes(compact(day(5), "16:00")));
  check("book: Theo's event marks us as the sender", /SCHEDULE-AGENT=CLIENT/.test(await event(id)));
  const notice = (await inbox(THEO)).filter((m) => m.subject === "New booking: Maya Okafor");
  check("book: Theo gets one notice, HTML, reply goes to the guest", notice.length === 1 && notice[0].htmlBody?.[0]?.type === "text/html" && notice[0].replyTo?.[0]?.email === MAYA, notice);
  const room = JSON.parse(Buffer.from(token.split(".")[0], "base64url").toString()).room;
  check("meet: the room has its sky", (await fetch(`${APP}/api/meet-sky/${room}.svg`)).ok);
  const ics = await (await fetch(`${APP}/api/invite.ics?t=${token}`)).text();
  check("the .ics download is the same event", ics.includes(`UID:${id}@schedule.theor.net`) && ics.includes("METHOD:PUBLISH"));

  got = await mailDuring(() => post("/api/reschedule", { token, slot: `${day(6)}T17:00:00Z`, timeZone: "America/New_York" }));
  check("guest moves it: one email", got.length === 1 && got[0].subject.startsWith("Moved:"), got.map((m) => m.subject));
  check("guest moves it: their calendar follows", (await guestCopy(id)).includes(compact(day(6), "17:00")));

  got = await mailDuring(recheck);
  check("restart: nothing is sent again", got.length === 0, got.map((m) => m.subject));

  got = await mailDuring(async () => { await ownerEdit(id, moveTo(day(7), "12:00", "12:45")); await recheck(); });
  check("Theo moves it: one email, saying so", got.length === 1 && Object.values(got[0].bodyValues).some((b: any) => b.value.includes("Theo Ryzhenkov moved your call")), got.map((m) => m.subject));
  check("Theo moves it: the guest's calendar follows", (await guestCopy(id)).includes(compact(day(7), "12:00")));

  got = await mailDuring(async () => { await ownerDelete(id); await recheck(); });
  check("Theo deletes it: nothing on the first look", got.length === 0, got.map((m) => m.subject));
  got = await mailDuring(recheck);
  check("Theo deletes it: one cancellation on the second", got.length === 1 && got[0].subject.startsWith("Cancelled:"), got.map((m) => m.subject));
  check("Theo deletes it: the guest's copy is cancelled", /STATUS:CANCELLED/.test(await guestCopy(id)));

  // A calendar app that drops SCHEDULE-AGENT when it saves.
  token = tokenOf((await book(5, "18:00")).manageUrl); id = idOf(token);
  await sleep(4000);
  got = await mailDuring(async () => { await ownerEdit(id, (s) => moveTo(day(8), "12:00", "12:45")(s).replace(/;SCHEDULE-AGENT=CLIENT/, "")); await recheck(); });
  check("mark dropped by the calendar app: exactly one email, Stalwart's", got.length === 1 && !got[0].subject.startsWith("Moved: call with"), got.map((m) => m.subject));
  got = await mailDuring(() => post("/api/cancel", { token }));
  check("…and a later cancellation is also exactly one", got.length === 1, got.map((m) => m.subject));

  // A booking made before this version, moved after it.
  await start(false);
  got = await mailDuring(async () => { token = tokenOf((await book(9, "16:00")).manageUrl); });
  id = idOf(token);
  check("old booking: Stalwart invites", got.length === 1 && !got[0].subject.startsWith("Booked:"), got.map((m) => m.subject));
  await start();
  got = await mailDuring(() => post("/api/reschedule", { token, slot: `${day(10)}T16:00:00Z` }));
  check("old booking moved: exactly one email, no stray cancellation", got.length === 1 && /STATUS:CONFIRMED/.test(await guestCopy(id)), got.map((m) => m.subject));

  // A calendar address that does not exist must not look like an empty one.
  const probe = await fetch(calUrl(THEO).replace("default", "missing"), { method: "REPORT", headers: { Authorization: auth(THEO), Depth: "1", "Content-Type": "application/xml" }, body: `<c:free-busy-query xmlns:c="urn:ietf:params:xml:ns:caldav"><c:time-range start="${compact(day(1), "10:00")}" end="${compact(day(2), "10:00")}"/></c:free-busy-query>` });
  check("a missing calendar fails the probe", !probe.ok, probe.status);
} finally {
  await stop();
}
console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
