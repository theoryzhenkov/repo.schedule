import { expect, test } from "bun:test";
import { bookedNotice, cancelledNotice, formatWindow, movedNotice } from "./email";

const guest = { guestName: "Ada", guestEmail: "ada@example.com" };
const a = { start: "2026-12-15T10:00:00.000Z", end: "2026-12-15T10:30:00.000Z" };
const b = { start: "2026-12-16T14:15:00.000Z", end: "2026-12-16T14:45:00.000Z" };

test("formatWindow shows the date and UTC range", () => {
  expect(formatWindow(a.start, a.end)).toBe("2026-12-15 10:00–10:30 UTC");
});

test("notices name the guest and the kind of change", () => {
  const booked = bookedNotice({ ...guest, ...a, notes: "hi", callLink: "https://m/x" });
  expect(booked.subject).toBe("New booking: Ada");
  expect(booked.text).toContain("When: 2026-12-15 10:00–10:30 UTC");
  expect(booked.text).toContain("Notes: hi");
  expect(booked.text).toContain("Call: https://m/x");

  const cancelled = cancelledNotice({ ...guest, ...a });
  expect(cancelled.subject).toBe("Cancelled: Ada");
  expect(cancelled.text).toBe(
    "Ada (ada@example.com) cancelled the meeting on 2026-12-15 10:00–10:30 UTC.",
  );

  const moved = movedNotice({ ...guest, from: a, to: b });
  expect(moved.subject).toBe("Moved: Ada");
  expect(moved.text).toContain("From: 2026-12-15 10:00–10:30 UTC");
  expect(moved.text).toContain("To: 2026-12-16 14:15–14:45 UTC");
  expect(moved.guest).toEqual({ name: "Ada", email: "ada@example.com" });
});
