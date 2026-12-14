import type { Config } from "./config";
import { stalwartAuthHeader } from "./stalwart";

// Files the owner's "new booking" notice straight into the Stalwart
// account's Inbox through JMAP, unread. Sending it as mail would not work:
// Stalwart drops a message an account sends to itself as a duplicate of the
// Sent copy. Guests need no email from us: Stalwart sends them a calendar
// invitation when the booking event is stored.

const USING = ["urn:ietf:params:jmap:core", "urn:ietf:params:jmap:mail"];

type MethodCall = [string, Record<string, unknown>, string];
type MethodResponse = [string, Record<string, any>, string];

async function jmap(config: Config, calls: MethodCall[]): Promise<MethodResponse[]> {
  const res = await fetch(config.stalwart.jmapUrl, {
    method: "POST",
    headers: {
      Authorization: stalwartAuthHeader(config),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ using: USING, methodCalls: calls }),
  });
  if (!res.ok) {
    throw new Error(`JMAP request failed: ${res.status} ${await res.text()}`);
  }
  const { methodResponses } = (await res.json()) as {
    methodResponses: MethodResponse[];
  };
  for (const [name, args] of methodResponses) {
    if (name === "error") throw new Error(`JMAP error: ${JSON.stringify(args)}`);
  }
  return methodResponses;
}

interface Inbox {
  accountId: string;
  mailboxId: string;
}

let cachedInbox: Promise<Inbox> | null = null;

/** Account and Inbox ids; looked up once per process. */
function inbox(config: Config): Promise<Inbox> {
  cachedInbox ??= (async () => {
    // The session resource sits next to the API endpoint. Its URLs point at
    // the public hostname, which this container cannot reach, so only the
    // account id is taken from it.
    const res = await fetch(new URL("session", config.stalwart.jmapUrl), {
      headers: { Authorization: stalwartAuthHeader(config) },
    });
    if (!res.ok) {
      throw new Error(`JMAP session failed: ${res.status} ${await res.text()}`);
    }
    const session = (await res.json()) as {
      primaryAccounts: Record<string, string>;
      accounts: Record<string, unknown>;
    };
    // Stalwart leaves the mail entry out of primaryAccounts for an app
    // password, even one allowed to file mail; its only account is ours.
    const accountId =
      session.primaryAccounts["urn:ietf:params:jmap:mail"] ??
      Object.keys(session.accounts)[0];
    if (!accountId) throw new Error("JMAP session lists no account");

    const [query] = await jmap(config, [
      ["Mailbox/query", { accountId, filter: { role: "inbox" } }, "m"],
    ]);
    const mailboxId = (query[1].ids as string[])[0];
    if (!mailboxId) throw new Error("No Inbox mailbox");
    return { accountId, mailboxId };
  })().catch((e) => {
    cachedInbox = null; // retry the lookup on the next booking
    throw e;
  });
  return cachedInbox;
}

export interface BookingDetails {
  guestName: string;
  guestEmail: string;
  date: string;
  timeDisplay: string;
  notes?: string;
  callLink?: string;
}

export async function fileOwnerNotice(
  config: Config,
  booking: BookingDetails,
): Promise<void> {
  const { accountId, mailboxId } = await inbox(config);
  const text = [
    `${booking.guestName} (${booking.guestEmail}) booked a meeting.`,
    "",
    `Date: ${booking.date}`,
    `Time: ${booking.timeDisplay} UTC`,
    booking.notes ? `Notes: ${booking.notes}` : "",
    booking.callLink ? `\nCall: ${booking.callLink}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  const [created] = await jmap(config, [
    [
      "Email/set",
      {
        accountId,
        create: {
          notice: {
            mailboxIds: { [mailboxId]: true },
            receivedAt: new Date().toISOString(),
            from: [{ name: config.schedule.ownerName, email: config.stalwart.senderEmail }],
            to: [{ email: config.schedule.ownerEmail }],
            replyTo: [{ name: booking.guestName, email: booking.guestEmail }],
            subject: `New booking: ${booking.guestName}`,
            bodyValues: { body: { value: text } },
            textBody: [{ partId: "body", type: "text/plain" }],
          },
        },
      },
      "e",
    ],
  ]);
  if (created[1].notCreated) {
    throw new Error(`Notice not filed: ${JSON.stringify(created[1].notCreated)}`);
  }
}
