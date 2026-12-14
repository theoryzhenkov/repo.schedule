import { describe, expect, test } from "bun:test";
import { isSlotFree, subtractInterval } from "./availability";

const at = (hhmm: string) => new Date(`2026-12-15T${hhmm}:00Z`);
const period = (a: string, b: string) => ({ start: at(a).toISOString(), end: at(b).toISOString() });

describe("subtractInterval", () => {
  test("drops a period that equals the interval", () => {
    expect(subtractInterval([period("10:00", "10:30")], period("10:00", "10:30"))).toEqual([]);
  });

  test("keeps periods that do not overlap, including touching ones", () => {
    const busy = [period("09:00", "10:00"), period("10:30", "11:00")];
    expect(subtractInterval(busy, period("10:00", "10:30"))).toEqual(busy);
  });

  test("keeps the parts of a merged period on either side", () => {
    expect(subtractInterval([period("09:00", "12:00")], period("10:00", "10:30"))).toEqual([
      period("09:00", "10:00"),
      period("10:30", "12:00"),
    ]);
  });
});

describe("isSlotFree", () => {
  const own = period("10:00", "10:30");
  const busy = [own, period("11:00", "11:30")];

  test("a slot overlapping a busy period is not free", () => {
    expect(isSlotFree(busy, 0, at("11:15"), at("11:45"))).toBe(false);
  });

  test("the buffer widens busy periods", () => {
    expect(isSlotFree(busy, 15, at("10:30"), at("10:45"))).toBe(false);
    expect(isSlotFree(busy, 15, at("10:45"), at("11:00"))).toBe(false);
    expect(isSlotFree(busy, 15, at("11:45"), at("12:00"))).toBe(true);
  });

  test("a booking's own interval blocks only when not ignored", () => {
    expect(isSlotFree(busy, 15, at("10:15"), at("10:45"))).toBe(false);
    expect(isSlotFree(busy, 15, at("10:15"), at("10:45"), own)).toBe(true);
  });

  test("ignoring the own interval still respects neighbours and their buffers", () => {
    // 15 min later would touch the 11:00 event's buffer
    expect(isSlotFree(busy, 15, at("10:30"), at("11:00"), own)).toBe(false);
    expect(isSlotFree(busy, 15, at("10:15"), at("10:45"), own)).toBe(true);
  });

  test("an adjacent event merged into the own period is not ignored", () => {
    const merged = [period("10:00", "11:00")]; // own 10:00-10:30 plus another 10:30-11:00
    expect(isSlotFree(merged, 0, at("10:00"), at("10:30"), own)).toBe(true);
    expect(isSlotFree(merged, 0, at("10:30"), at("11:00"), own)).toBe(false);
  });
});
