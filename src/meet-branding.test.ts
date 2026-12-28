import { describe, expect, test } from "bun:test";
import { branding, roomOf, skySvg } from "./meet-branding";
import { sampleRow } from "./test-helpers";

const ROOM = "3f9a61c0e2b84d77a1c5e0d2";

describe("meet branding", () => {
  test("reads the room from Jitsi's conferenceFqn", () => {
    expect(roomOf(ROOM)).toBe(ROOM);
    expect(roomOf(`Tenant/${ROOM.toUpperCase()}`)).toBe(ROOM);
    for (const bad of [null, "", "short", "../etc/passwd", 'a"b)c;d=e'.repeat(3)]) expect(roomOf(bad)).toBeNull();
  });

  test("an unknown or cancelled room gets the theme alone", () => {
    for (const row of [null, sampleRow({}, { status: "CANCELLED" })]) {
      const b = branding("https://s.test", ROOM, row);
      expect(b.premeetingBackground).toBeUndefined();
      expect(b.customTheme.palette.action01).toBe("#7440d8");
    }
  });

  test("a booked room's answers never name the guest", () => {
    const row = sampleRow();
    const b = JSON.stringify(branding("https://s.test", ROOM, row));
    expect(b).toContain(`/api/meet-sky/${ROOM}.svg`);
    const svg = skySvg({ start: Date.parse(row.booking.start), end: Date.parse(row.booking.end), guest: row.guestPlace, owner: null, ownerName: "Theo R", font: "data:," });
    for (const out of [b, svg]) {
      expect(out).not.toMatch(/maya|okafor/i);
    }
    expect(svg).toContain("NEW YORK");
    expect(svg).toContain("11:00");
  });
});
