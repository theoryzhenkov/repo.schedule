import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { Store, type Change, type Mail } from "./store";
import { NOW, sampleRow } from "./test-helpers";

const mail = (audience: "guest" | "owner", subject = "s"): Mail => ({ audience, subject, text: "t" });
const booked = (row = sampleRow()): Change => ({ kind: "booked", by: "guest", after: row });

describe("store", () => {
  test("survives a restart with its queue and unsettled writes", () => {
    const dir = mkdtempSync(join(tmpdir(), "schedule-"));
    try {
      const path = join(dir, "state.sqlite");
      const a = new Store(path);
      a.commit(booked(), [mail("guest")], NOW);
      a.begin(booked(sampleRow({ id: "b2" })), NOW);
      a.close();
      const b = new Store(path);
      expect(b.get("b1")).toEqual(sampleRow());
      expect(b.due(NOW)).toHaveLength(1);
      expect(b.staleIntents(60_000, NOW + 60_000).map((c) => c.after.booking.id)).toEqual(["b2"]);
      expect(b.staleIntents(60_000, NOW + 1000)).toEqual([]);
      b.close();
    } finally {
      rmSync(dir, { recursive: true });
    }
  });

  test("a newer invitation replaces an unsent one; owner notices all stay", () => {
    const s = new Store(":memory:");
    s.commit(booked(), [mail("guest", "one"), mail("owner", "n1")], NOW);
    const first = s.due(NOW)[0];
    s.commit(booked(), [mail("guest", "two"), mail("owner", "n2")], NOW + 1);
    expect(s.due(NOW + 1).map((r) => r.mail.subject)).toEqual(["n1", "two", "n2"]);
    expect(s.isPending(first.id)).toBe(false);
    // The send that was in flight when it was replaced must not revive it.
    s.failed(first.id, "x", NOW);
    expect(s.due(NOW + 1)).toHaveLength(3);
  });

  test("lists only bookings still ahead and not cancelled", () => {
    const s = new Store(":memory:");
    s.save(sampleRow());
    s.save(sampleRow({ id: "past", end: "2027-01-01T10:00:00.000Z" }));
    s.save(sampleRow({ id: "off" }, { status: "CANCELLED" }));
    expect(s.upcoming(NOW).map((r) => r.booking.id)).toEqual(["b1"]);
  });

  test("forgets guests a month after the call", () => {
    const s = new Store(":memory:");
    s.commit(booked(), [mail("guest")], NOW);
    s.sent(s.due(NOW)[0].id);
    s.prune(Date.parse("2027-02-03T00:00:00Z"));
    expect(s.get("b1")).not.toBeNull();
    s.prune(Date.parse("2027-02-05T00:00:00Z"));
    expect(s.get("b1")).toBeNull();
    expect(s.byRoom("3f9a61c0e2b84d77a1c5e0d2")).toBeNull();
  });
});
