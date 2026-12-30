import { describe, expect, test } from "bun:test";
import { EventGoneError, type StoredEvent } from "./calendar";
import { Store } from "./store";
import { config, NOW, sampleRow, stored } from "./test-helpers";
import { checkCalendar } from "./watch";

type Event = StoredEvent | "gone" | Error;
function setup(row = sampleRow()) {
  const store = new Store(":memory:");
  store.save(row);
  const state = { event: stored(row) as Event, probe: true };
  const check = (now = NOW) =>
    checkCalendar(
      config,
      store,
      {
        getEvent: async () => {
          if (state.event === "gone") throw new EventGoneError();
          if (state.event instanceof Error) throw state.event;
          return state.event;
        },
        probe: async () => {
          if (!state.probe) throw new Error("calendar unreachable");
        },
      },
      now,
    );
  const mails = () => store.due(NOW + 1e9).map((r) => r.mail);
  return { store, state, check, mails, row };
}
const move = (e: StoredEvent): StoredEvent => ({
  ...e,
  start: "2027-01-06T17:00:00.000Z",
  end: "2027-01-06T17:45:00.000Z",
});

const log = console.log, err = console.error;
const hush = () => ((console.log = () => {}), (console.error = () => {}));
const speak = () => ((console.log = log), (console.error = err));
const it = (name: string, fn: () => Promise<void>) =>
  test(name, async () => {
    hush();
    try {
      await fn();
    } finally {
      speak();
    }
  });

describe("owner edits", () => {
  it("an untouched event sends nothing", async () => {
    const t = setup();
    await t.check();
    expect(t.mails()).toEqual([]);
  });

  it("a move mails the guest once, above the last SEQUENCE, and not the owner", async () => {
    const t = setup();
    t.state.event = stored(t.row, move);
    await t.check();
    await t.check();
    const [m, ...rest] = t.mails();
    expect(rest).toEqual([]);
    expect(m.audience).toBe("guest");
    expect(m.subject).toBe("Moved: call with Theo, now Wed 6 Jan 12:00");
    expect(m.text).toContain("Theo Ryzhenkov moved your call.");
    expect(m.calendar!.ics).toContain("SEQUENCE:101");
    expect(m.calendar!.ics).toContain("DTSTART:20270106T170000Z");
    expect(t.store.get("b1")!.booking.start).toBe("2027-01-06T17:00:00.000Z");
  });

  it("a deletion cancels only on the second look", async () => {
    const t = setup();
    t.state.event = "gone";
    await t.check();
    expect(t.mails()).toEqual([]);
    await t.check();
    await t.check();
    expect(t.mails()).toHaveLength(1);
    expect(t.mails()[0].calendar!.method).toBe("CANCEL");
    expect(t.mails()[0].text).toContain("Theo Ryzhenkov cancelled your call.");
  });

  it("an event that comes back is not cancelled", async () => {
    const t = setup();
    t.state.event = "gone";
    await t.check();
    t.state.event = stored(t.row);
    await t.check();
    t.state.event = "gone";
    await t.check();
    expect(t.mails()).toEqual([]);
  });

  it("a calendar that cannot be read never cancels anything", async () => {
    const t = setup();
    t.state.event = "gone";
    t.state.probe = false;
    for (let i = 0; i < 5; i++) await expect(t.check()).rejects.toThrow("unreachable");
    t.state.probe = true;
    t.state.event = new Error("503");
    for (let i = 0; i < 5; i++) await t.check();
    expect(t.mails()).toEqual([]);
  });

  it("stays quiet when a calendar app dropped our mark: Stalwart has mailed", async () => {
    const t = setup();
    t.state.event = stored(t.row, (e) => ({
      ...move(e),
      attendees: e.attendees.map((a) => ({ ...a, invite: true })),
    }));
    await t.check();
    expect(t.mails()).toEqual([]);
    expect(t.store.get("b1")!.agent).toBe("SERVER");
    t.state.event = "gone";
    await t.check();
    await t.check();
    expect(t.mails()).toEqual([]);
  });

  it("a guest's reply is not an owner edit", async () => {
    const t = setup();
    t.state.event = stored(t.row, (e) => ({ ...e, etag: '"etag-reply"' }));
    await t.check();
    expect(t.mails()).toEqual([]);
  });

  it("leaves a booking alone while its own write is unsettled", async () => {
    const t = setup();
    t.store.begin({ kind: "moved", by: "guest", after: sampleRow({}, { sequence: 200 }) }, NOW);
    t.state.event = stored(t.row, move);
    await t.check();
    expect(t.mails()).toEqual([]);
  });
});

describe("writes whose outcome was lost", () => {
  const later = NOW + 61_000;
  it("are finished when the calendar has them", async () => {
    const t = setup();
    const after = sampleRow({ id: "b2" }, { sequence: 200 });
    t.store.begin({ kind: "booked", by: "guest", after }, NOW);
    t.state.event = stored(after);
    await t.check(later);
    expect(t.store.get("b2")).toEqual(after);
    expect(t.mails().map((m) => m.audience).sort()).toEqual(["guest", "owner"]);
  });
  it("are forgotten when it does not", async () => {
    const t = setup();
    t.store.begin({ kind: "booked", by: "guest", after: sampleRow({ id: "b2" }, { sequence: 200 }) }, NOW);
    t.state.event = "gone";
    await t.check(later);
    expect(t.store.get("b2")).toBeNull();
    expect(t.store.hasIntent("b2")).toBe(false);
    expect(t.mails()).toEqual([]);
  });
});
