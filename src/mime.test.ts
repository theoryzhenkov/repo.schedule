import { expect, test } from "bun:test";
import { buildMessage, encodeHeader, formatAddress } from "./mime";

const base = {
  from: { name: "Theo Ryzhenkov", email: "theo@theor.net" },
  to: { name: "Ada Countess", email: "ada@example.com" },
  subject: "Booked: Tue 22 Dec, 11:00",
  text: "plain body",
  html: "<p>html body</p>",
  domain: "schedule.theor.net",
  date: new Date("2026-12-20T14:10:00Z"),
};
const decode = (msg: string, type: string) => {
  const m = new RegExp(`Content-Type: ${type}[^\\r]*\\r\\n(?:[^\\r]+\\r\\n)*\\r\\n([A-Za-z0-9+/=\\r\\n]+?)\\r\\n--`).exec(msg);
  return m ? Buffer.from(m[1].replace(/\r\n/g, ""), "base64").toString("utf8") : null;
};

test("an invitation carries text, html, calendar and an .ics", () => {
  const msg = buildMessage({ ...base, calendar: { ics: "BEGIN:VCALENDAR\r\nMETHOD:REQUEST\r\nEND:VCALENDAR\r\n", method: "REQUEST" } }, "id-1");
  expect(msg).toContain('Content-Type: multipart/mixed; boundary="=_mix_id1"');
  expect(msg).toContain('Content-Type: multipart/alternative; boundary="=_alt_id1"');
  expect(msg).toContain("Content-Type: text/calendar; charset=utf-8; method=REQUEST");
  expect(msg).toContain('Content-Disposition: attachment; filename="invite.ics"');
  expect(decode(msg, "text/plain")).toBe("plain body");
  expect(decode(msg, "text/html")).toBe("<p>html body</p>");
  expect(decode(msg, "text/calendar")).toContain("METHOD:REQUEST");
  // text, html, calendar in that order: clients pick the last they understand
  expect(msg.indexOf("text/plain")).toBeLessThan(msg.indexOf("text/html"));
  expect(msg.indexOf("text/html")).toBeLessThan(msg.indexOf("text/calendar"));
});

test("a notice without a calendar is a plain alternative", () => {
  const msg = buildMessage(base, "id-2");
  expect(msg).not.toContain("multipart/mixed");
  expect(msg).not.toContain("text/calendar");
  expect(msg).toContain("Content-Type: multipart/alternative");
});

test("headers are CRLF, dated and identified", () => {
  const msg = buildMessage(base, "id-3");
  const head = msg.split("\r\n\r\n")[0];
  expect(head).toContain('From: "Theo Ryzhenkov" <theo@theor.net>');
  expect(head).toContain('To: "Ada Countess" <ada@example.com>');
  expect(head).toContain("Date: Sun, 20 Dec 2026 14:10:00 +0000");
  expect(head).toContain("Message-ID: <id-3@schedule.theor.net>");
  expect(msg.replace(/\r\n/g, "")).not.toContain("\n");
});

test("non-ASCII names and subjects are encoded; header injection is cut", () => {
  expect(encodeHeader("Встреча")).toBe(`=?UTF-8?B?${Buffer.from("Встреча").toString("base64")}?=`);
  expect(encodeHeader("a\r\nBcc: x@y")).toBe("a Bcc: x@y");
  expect(formatAddress({ name: 'Ada "A"', email: "a@b.c" })).toBe('"Ada A" <a@b.c>');
  expect(formatAddress({ name: "Zoë", email: "z@b.c\r\nBcc: x" })).toBe(`${encodeHeader("Zoë")} <z@b.cBcc: x>`);
  expect(buildMessage({ ...base, subject: "x\r\nBcc: evil@x" }, "id-4")).not.toContain("\r\nBcc:");
});

test("base64 lines stay within 76 characters", () => {
  const msg = buildMessage({ ...base, html: "x".repeat(5000) }, "id-5");
  for (const l of msg.split("\r\n")) expect(l.length).toBeLessThanOrEqual(998);
  const body = msg.split("\r\n").filter((l) => /^[A-Za-z0-9+/=]{20,}$/.test(l));
  expect(body.every((l) => l.length <= 76)).toBe(true);
});
