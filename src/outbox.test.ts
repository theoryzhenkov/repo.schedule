import { describe, expect, test } from "bun:test";
import type { GuestMessage, OwnerNotice } from "./email";
import { mailsFor } from "./notify";
import { flushOutbox } from "./outbox";
import { Store } from "./store";
import { config, NOW, sampleRow } from "./test-helpers";

const MINUTE = 60_000;

function setup(fail: () => boolean) {
  const store = new Store(":memory:");
  const change = { kind: "booked", by: "guest", after: sampleRow() } as const;
  store.commit(change, mailsFor(config, change), NOW);
  const guest: GuestMessage[] = [], owner: OwnerNotice[] = [];
  let clock = NOW;
  const run = () =>
    flushOutbox(
      config,
      store,
      {
        guest: async (_c, m) => {
          guest.push(m);
          m.onImported("email-1");
          if (fail()) throw new Error("relay down");
        },
        owner: async (_c, n) => void owner.push(n),
      },
      () => clock,
    );
  return { store, guest, owner, run, at: (ms: number) => (clock = NOW + ms) };
}

const quiet = async (fn: () => Promise<void>) => {
  const log = console.error;
  console.error = () => {};
  try {
    await fn();
  } finally {
    console.error = log;
  }
};

describe("outbox", () => {
  test("sends the invitation and the owner's notice once", async () => {
    const t = setup(() => false);
    await t.run();
    await t.run();
    expect(t.guest).toHaveLength(1);
    expect(t.guest[0].to).toEqual({ name: "Maya Okafor", email: "maya@okafor.studio" });
    expect(t.guest[0].mail.calendar?.method).toBe("REQUEST");
    expect(t.owner.map((n) => n.subject)).toEqual(["New booking: Maya Okafor"]);
  });

  test("retries with the same Message-ID, without filing a second copy", () =>
    quiet(async () => {
      let down = true;
      const t = setup(() => down);
      await t.run();
      t.at(29_000);
      await t.run();
      expect(t.guest).toHaveLength(1); // not due yet
      down = false;
      t.at(30_000);
      await t.run();
      expect(t.guest).toHaveLength(2);
      expect(t.guest[1].id).toBe(t.guest[0].id);
      expect(t.guest.map((g) => g.emailId)).toEqual([null, "email-1"]);
    }));

  test("gives up after half an hour and tells the owner, with the file to forward", () =>
    quiet(async () => {
      const t = setup(() => true);
      for (let m = 0; m <= 60; m++) {
        t.at(m * MINUTE);
        await t.run();
      }
      expect(t.guest).toHaveLength(6);
      const last = t.owner[t.owner.length - 1];
      expect(last.subject).toBe("Not delivered: Maya Okafor");
      expect(last.text).toContain("maya@okafor.studio");
      expect(last.calendar?.ics).toContain("METHOD:REQUEST");
      expect(t.owner).toHaveLength(2);
    }));
});
