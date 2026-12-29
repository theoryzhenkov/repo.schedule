import { describe, expect, test } from "bun:test";
import { isoInterval, isoWeek, renderMail, type MailView } from "./mail-view";

const v: MailView = {
  kind: "booked",
  audience: "guest",
  ownerName: "Theo Ryzhenkov",
  guestName: "Ada Countess",
  guestEmail: "ada@example.com",
  start: "2026-12-22T16:00:00.000Z",
  end: "2026-12-22T16:45:00.000Z",
  owner: { city: "Tbilisi", timeZone: "Asia/Tbilisi", lat: 41.72, lon: 44.82 },
  guest: { city: "New York", timeZone: "America/New_York", lat: 40.71, lon: -74.01 },
  callLink: "https://meet.theor.net/r?jwt=x",
  manageUrl: "https://schedule.theor.net/manage?t=y",
  publicUrl: "https://schedule.theor.net",
};

describe("ISO 8601 interval", () => {
  test("uses the ISO week date of the UTC start", () => {
    expect(isoInterval(v.start, v.end)).toBe("2026-W52-2T16:00Z/PT45M");
    expect(isoWeek("2026-12-31T10:00:00Z")).toEqual([2026, 53, 4]); // 2026 has 53 ISO weeks
    expect(isoWeek("2027-01-01T10:00:00Z")).toEqual([2026, 53, 5]); // still 2026's last week
    expect(isoWeek("2027-01-04T10:00:00Z")).toEqual([2027, 1, 1]);
  });
});

describe("guest emails", () => {
  test("lead with the guest's own time and name the owner's", () => {
    const m = renderMail(v);
    expect(m.subject).toBe("Booked: call with Theo, Tue 22 Dec 11:00");
    expect(m.text).toContain("Tue 22 Dec, 11:00–11:45 your time");
    expect(m.text).toContain("20:00 for Theo in Tbilisi");
    expect(m.text).toContain("2026-W52-2T16:00Z/PT45M");
    expect(m.html).toContain("Join the call");
    expect(m.html).toContain("https://schedule.theor.net/manage?t=y");
  });

  test("fall back to UTC when the guest's zone is unknown, with one sky", () => {
    const m = renderMail({ ...v, guest: null });
    expect(m.text).toContain("Tue 22 Dec, 16:00–16:45 UTC");
    expect(m.html).not.toContain("NEW YORK");
    expect(m.html).toContain("TBILISI");
  });

  test("a moved call names the old time", () => {
    const m = renderMail({ ...v, kind: "moved", previous: { start: v.start, end: v.end }, start: "2026-12-23T17:00:00.000Z", end: "2026-12-23T17:45:00.000Z" });
    expect(m.subject).toBe("Moved: call with Theo, now Wed 23 Dec 12:00");
    expect(m.text).toContain("Was: Tue 22 Dec, 11:00");
  });

  test("a cancellation offers a new booking, not the call", () => {
    const m = renderMail({ ...v, kind: "cancelled" });
    expect(m.subject).toBe("Cancelled: call with Theo, Tue 22 Dec 11:00");
    expect(m.html).not.toContain("Join the call");
    expect(m.html).not.toContain("manage?t=");
    expect(m.text).toContain("Book a new time: https://schedule.theor.net");
  });
});

describe("owner notices", () => {
  test("keep their subjects, show the owner's time and the guest's", () => {
    const m = renderMail({ ...v, audience: "owner" });
    expect(m.subject).toBe("New booking: Ada Countess");
    expect(m.text).toContain("Tue 22 Dec, 20:00–20:45 your time");
    expect(m.text).toContain("11:00 for Ada in New York");
    expect(m.html).toContain("https://schedule.theor.net/manage?t=y");
    expect(m.text).toContain("Reschedule or cancel: https://schedule.theor.net/manage?t=y");
  });
});

test("escapes everything a guest typed", () => {
  const m = renderMail({ ...v, guestName: '<img src=x onerror=alert(1)>', notes: '"><script>x</script>' , audience: "owner" });
  expect(m.html).not.toContain("<script>");
  expect(m.html).not.toContain("<img src=x");
  expect(m.html).toContain("&lt;script&gt;");
});
