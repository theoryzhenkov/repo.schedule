// Sends queued mail, with retries that survive a restart.
import type { Config } from "./config";
import { fileOwnerNotice, sendGuestMail } from "./email";
import { undeliveredNotice } from "./notify";
import type { OutboxRow, Store } from "./store";

const SECOND = 1000, MINUTE = 60 * SECOND, HOUR = 60 * MINUTE;
/** Waits after each failed attempt: about half an hour in all. */
const BACKOFF = [30 * SECOND, 2 * MINUTE, 5 * MINUTE, 10 * MINUTE, 15 * MINUTE];
/** Owner notices then go on hourly this long: they are the last resort. */
const OWNER_LIMIT = 48 * HOUR;

/** When to try again after `attempts` failures, or null to give up. */
export function nextAttempt(row: Pick<OutboxRow, "attempts" | "createdAt" | "mail">, now: number): number | null {
  const wait = BACKOFF[row.attempts];
  if (wait !== undefined) return now + wait;
  if (row.mail.audience === "owner" && now - row.createdAt < OWNER_LIMIT) return now + HOUR;
  return null;
}

export interface Senders {
  guest: typeof sendGuestMail;
  owner: typeof fileOwnerNotice;
}

let running: Promise<void> | null = null;

/** Send everything due. Calls while one is running share it. */
export function flushOutbox(
  config: Config,
  store: Store,
  senders: Senders = { guest: sendGuestMail, owner: fileOwnerNotice },
  now: () => number = Date.now,
): Promise<void> {
  running ??= flush(config, store, senders, now).finally(() => (running = null));
  return running;
}

async function flush(config: Config, store: Store, senders: Senders, now: () => number): Promise<void> {
  for (const row of store.due(now())) {
    const booking = store.get(row.bookingId)?.booking;
    if (!booking) {
      store.failed(row.id, "Booking is no longer on record", null);
      continue;
    }
    // A later change may have replaced it while an earlier one was sending.
    if (!store.isPending(row.id)) continue;
    const guest = { name: booking.name, email: booking.email };
    try {
      if (row.mail.audience === "guest")
        await senders.guest(config, {
          id: row.id,
          to: guest,
          mail: row.mail,
          emailId: row.emailId,
          onImported: (emailId) => store.imported(row.id, emailId),
        });
      else await senders.owner(config, { ...row.mail, guest });
      store.sent(row.id);
    } catch (e) {
      const next = nextAttempt(row, now());
      store.failed(row.id, String(e), next);
      console.error(
        `Mail ${row.id} (${row.mail.audience}, booking ${row.bookingId}) failed, attempt ${row.attempts + 1}, ${next ? "will retry" : "giving up"}:`,
        e,
      );
      if (next === null && row.mail.audience === "guest")
        store.enqueue(row.bookingId, undeliveredNotice(booking, row.mail), now());
    }
  }
}
