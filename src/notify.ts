// The mail a change to a booking causes. Pure: queued by the store, sent by
// the outbox.
import { bookingEvent } from "./booking";
import type { Config } from "./config";
import { bookedNotice, cancelledNotice, movedNotice, formatWindow, type OwnerNotice } from "./email";
import { buildItip } from "./itip";
import { linksFor } from "./links";
import { renderMail, type MailView } from "./mail-view";
import type { Change, Mail } from "./store";

const PUBLIC_URL = "https://schedule.theor.net";

function view(config: Config, change: Change, audience: "guest" | "owner"): MailView {
  const { booking, guestPlace } = change.after;
  return {
    kind: change.kind,
    by: change.by,
    audience,
    ownerName: config.schedule.ownerName,
    guestName: booking.name,
    guestEmail: booking.email,
    start: booking.start,
    end: booking.end,
    previous: change.previous,
    owner: config.schedule.place,
    guest: guestPlace,
    notes: change.kind === "booked" ? booking.notes : undefined,
    ...linksFor(config, booking),
    publicUrl: config.manage?.publicUrl ?? PUBLIC_URL,
  };
}

/** The guest's invitation, update or cancellation. */
export function guestMail(config: Config, change: Change): Mail {
  const { booking, sequence } = change.after;
  const method = change.kind === "cancelled" ? "CANCEL" : "REQUEST";
  const event = bookingEvent(config, booking, linksFor(config, booking));
  return {
    audience: "guest",
    ...renderMail(view(config, change, "guest")),
    calendar: { ics: buildItip(method, { ...event, sequence }), method },
  };
}

/** The owner's notice of what a guest did. */
export function ownerNotice(config: Config, change: Change): OwnerNotice {
  const { booking } = change.after;
  const d = {
    guestName: booking.name,
    guestEmail: booking.email,
    notes: booking.notes,
    callLink: linksFor(config, booking).callLink,
    start: booking.start,
    end: booking.end,
  };
  const notice =
    change.kind === "booked"
      ? bookedNotice(d)
      : change.kind === "cancelled"
        ? cancelledNotice(d)
        : movedNotice({ ...d, from: change.previous ?? d, to: d });
  return { ...notice, html: renderMail(view(config, change, "owner")).html };
}

/**
 * Everything to send for a change. The guest hears from us only when the
 * event names this app as the sender; the owner is not told of their own edits.
 */
export function mailsFor(config: Config, change: Change): Mail[] {
  const mails: Mail[] = [];
  if (change.after.agent === "CLIENT") mails.push(guestMail(config, change));
  if (change.by === "guest") {
    const { subject, text, html } = ownerNotice(config, change);
    mails.push({ audience: "owner", subject, text, html });
  }
  return mails;
}

/** Tells the owner that a guest never got their mail; carries it to forward. */
export function undeliveredNotice(guest: { name: string; email: string; start: string; end: string }, mail: Mail): Mail {
  return {
    audience: "owner",
    subject: `Not delivered: ${guest.name}`,
    text: [
      `This email to ${guest.name} (${guest.email}) could not be sent, after several attempts:`,
      "",
      `${mail.subject}`,
      `When: ${formatWindow(guest.start, guest.end)}`,
      "",
      "They have not heard from us, so please tell them yourself. The calendar file is attached to forward.",
    ].join("\n"),
    calendar: mail.calendar,
  };
}
