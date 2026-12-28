// Tells guests about changes the owner makes in their own calendar app.
// Stalwart does this for events it schedules; for ours it stays silent, so
// the app re-reads each upcoming booking at the address it already knows. It
// never lists the calendar, and has no permission to.
import { EventGoneError, getEvent, getFreeBusy, type StoredEvent } from "./calendar";
import type { Config } from "./config";
import { scheduleAgent } from "./ical";
import { withLock } from "./lock";
import { mailsFor } from "./notify";
import type { BookingRow, Change, Store } from "./store";

/** A missing event counts as deleted on this many checks in a row. */
const MISSES_TO_CANCEL = 2;
const INTENT_GRACE_MS = 60_000;

export interface Calendar {
  getEvent: (config: Config, id: string) => Promise<StoredEvent>;
  /** Throws unless the booking calendar itself can be read. */
  probe: (config: Config) => Promise<unknown>;
}

const live: Calendar = {
  getEvent,
  probe: (config) => {
    const now = Date.now();
    return getFreeBusy(config, new Date(now).toISOString(), new Date(now + 3_600_000).toISOString());
  },
};

/** What the owner changed, or null. A null event is one that is gone. */
export function ownerChange(row: BookingRow, event: StoredEvent | null): Change | null {
  const { booking } = row;
  // The event says who mails the guest. If a calendar app dropped our mark,
  // Stalwart has already sent this change and will send the next ones.
  const agent = event ? (scheduleAgent(event.ics, booking.email) ?? row.agent) : row.agent;
  const gone = !event || event.status === "CANCELLED" || scheduleAgent(event.ics, booking.email) === null;
  const sequence = Math.max(row.sequence + 1, event?.sequence ?? 0);
  if (gone) return { kind: "cancelled", by: "owner", after: { ...row, agent, sequence, status: "CANCELLED" } };
  const previous = { start: booking.start, end: booking.end };
  if (event.start === previous.start && event.end === previous.end) return null;
  return {
    kind: "moved",
    by: "owner",
    previous,
    after: { ...row, agent, sequence, booking: { ...booking, start: event.start, end: event.end } },
  };
}

/** Finish or forget calendar writes whose outcome was lost (crash, timeout). */
async function settleIntents(config: Config, store: Store, cal: Calendar, now: number): Promise<void> {
  for (const { after } of store.staleIntents(INTENT_GRACE_MS, now)) {
    const id = after.booking.id;
    await withLock(id, async () => {
      const change = store.staleIntents(INTENT_GRACE_MS, now).find((c) => c.after.booking.id === id);
      if (!change) return;
      const event = await cal.getEvent(config, id).catch((e) => {
        if (e instanceof EventGoneError) return null;
        throw e;
      });
      if (event && event.sequence >= change.after.sequence) store.commit(change, mailsFor(config, change), now);
      else store.drop(id);
    });
  }
}

/** One pass over every upcoming booking. Throws when the calendar is unreachable. */
export async function checkCalendar(config: Config, store: Store, cal: Calendar = live, now = Date.now()): Promise<void> {
  await settleIntents(config, store, cal, now);
  let probed = false;
  for (const { booking: { id } } of store.upcoming(now)) {
    await withLock(id, async () => {
      // Read again under the lock: the guest may have just changed it.
      const row = store.get(id);
      if (!row || row.status === "CANCELLED" || store.hasIntent(id)) return;
      let event: StoredEvent | null = null;
      try {
        event = await cal.getEvent(config, id);
      } catch (e) {
        if (!(e instanceof EventGoneError)) {
          // One unreadable event must not hide the others.
          console.error(`Calendar check failed for booking ${id}:`, e);
          return;
        }
        // A wrong address or a lost calendar also answers 404. Never mail
        // cancellations on that evidence.
        if (!probed) await cal.probe(config);
        probed = true;
      }
      const change = ownerChange(row, event);
      if (!change) {
        store.found(id);
        const agent = event && scheduleAgent(event.ics, row.booking.email);
        if (agent && agent !== row.agent) store.save({ ...row, agent });
        return;
      }
      if (change.kind === "cancelled" && event?.status !== "CANCELLED" && store.miss(id) < MISSES_TO_CANCEL) return;
      // Nobody needs mail about a call moved into the past.
      const over = change.kind === "moved" && Date.parse(change.after.booking.end) <= now;
      store.commit(change, over ? [] : mailsFor(config, change), now);
      console.log(`Owner ${change.kind} booking ${id}; guest mailed by ${change.after.agent === "CLIENT" ? "us" : "Stalwart"}`);
    });
  }
}
