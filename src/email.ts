import type { Config } from "./config";
import { buildMessage } from "./mime";
import { stalwartAuthHeader } from "./stalwart";
import type { Mail } from "./store";

// Mail through the Stalwart account's JMAP API.
//  - The owner's notices are filed straight into the Inbox, unread. Sending
//    them would not work: Stalwart drops a message an account sends to itself
//    as a duplicate of the Sent copy.
//  - A guest's invitation is imported into Sent and submitted from there.

const USING = [
  "urn:ietf:params:jmap:core",
  "urn:ietf:params:jmap:mail",
  "urn:ietf:params:jmap:submission",
];
const TIMEOUT_MS = 15_000;

type MethodCall = [string, Record<string, unknown>, string];
type MethodResponse = [string, Record<string, any>, string];

async function jmap(config: Config, calls: MethodCall[]): Promise<MethodResponse[]> {
  const res = await fetch(config.stalwart.jmapUrl, {
    method: "POST",
    headers: {
      Authorization: stalwartAuthHeader(config),
      "Content-Type": "application/json",
    },
    signal: AbortSignal.timeout(TIMEOUT_MS),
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

interface Account {
  accountId: string;
  inboxId: string;
  sentId: string;
}

let cachedAccount: Promise<Account> | null = null;

/** Account and mailbox ids; looked up once per process. */
function account(config: Config): Promise<Account> {
  cachedAccount ??= (async () => {
    // The session resource sits next to the API endpoint. Its URLs point at
    // the public hostname, which this container cannot reach, so only the
    // account id is taken from it.
    const res = await fetch(new URL("session", config.stalwart.jmapUrl), {
      headers: { Authorization: stalwartAuthHeader(config) },
      signal: AbortSignal.timeout(TIMEOUT_MS),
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

    const [inbox, sent] = await jmap(config, [
      ["Mailbox/query", { accountId, filter: { role: "inbox" } }, "i"],
      ["Mailbox/query", { accountId, filter: { role: "sent" } }, "s"],
    ]);
    const inboxId = (inbox[1].ids as string[])[0];
    const sentId = (sent[1].ids as string[])[0];
    if (!inboxId || !sentId) throw new Error("No Inbox or Sent mailbox");
    return { accountId, inboxId, sentId };
  })().catch((e) => {
    cachedAccount = null; // look it up again next time
    throw e;
  });
  return cachedAccount;
}

/** Upload a blob; returns its id. */
async function upload(config: Config, accountId: string, type: string, body: string): Promise<string> {
  const url = new URL(`upload/${encodeURIComponent(accountId)}/`, config.stalwart.jmapUrl);
  const res = await fetch(url, {
    method: "POST",
    headers: { Authorization: stalwartAuthHeader(config), "Content-Type": type },
    signal: AbortSignal.timeout(TIMEOUT_MS),
    body,
  });
  if (!res.ok) throw new Error(`JMAP upload failed: ${res.status} ${await res.text()}`);
  return ((await res.json()) as { blobId: string }).blobId;
}

export interface GuestMessage {
  /** Message-ID stem; the same on every attempt. */
  id: string;
  to: { name: string; email: string };
  mail: Mail;
  /** The copy in Sent from an earlier attempt, if it got that far. */
  emailId: string | null;
  onImported: (emailId: string) => void;
}

/** Send mail to a guest as the owner; the copy stays in Sent. */
export async function sendGuestMail(config: Config, m: GuestMessage): Promise<void> {
  const { accountId, sentId } = await account(config);
  const from = config.stalwart.senderEmail;
  let emailId = m.emailId;
  if (!emailId) {
    const raw = buildMessage(
      {
        from: { name: config.schedule.ownerName, email: from },
        to: m.to,
        subject: m.mail.subject,
        text: m.mail.text,
        html: m.mail.html ?? "",
        calendar: m.mail.calendar,
        domain: from.split("@")[1],
      },
      m.id,
    );
    const blobId = await upload(config, accountId, "message/rfc822", raw);
    const [imported] = await jmap(config, [
      ["Email/import", { accountId, emails: { m: { blobId, mailboxIds: { [sentId]: true }, keywords: { $seen: true } } } }, "i"],
    ]);
    emailId = imported[1].created?.m?.id ?? null;
    if (!emailId) throw new Error(`Email not imported: ${JSON.stringify(imported[1].notCreated)}`);
    m.onImported(emailId);
  }

  const [identities] = await jmap(config, [["Identity/get", { accountId, ids: null }, "i"]]);
  const identityId = (identities[1].list as { id: string; email: string }[]).find(
    (i) => i.email.toLowerCase() === from.toLowerCase(),
  )?.id;
  if (!identityId) throw new Error(`No JMAP identity for ${from}`);
  const [submitted] = await jmap(config, [
    [
      "EmailSubmission/set",
      {
        accountId,
        create: { s: { identityId, emailId, envelope: { mailFrom: { email: from }, rcptTo: [{ email: m.to.email }] } } },
      },
      "s",
    ],
  ]);
  if (!submitted[1].created?.s) throw new Error(`Email not submitted: ${JSON.stringify(submitted[1].notCreated)}`);
}

export interface OwnerNotice {
  subject: string;
  text: string;
  html?: string;
  /** Attached as invite.ics, for an invitation that could not be sent. */
  calendar?: { ics: string };
  /** The guest, so replying to the notice reaches them. */
  guest: { name: string; email: string };
}

export interface NoticeDetails {
  guestName: string;
  guestEmail: string;
  notes?: string;
  callLink?: string;
}

/** "2026-12-15 10:00–10:30 UTC" */
export function formatWindow(start: string, end: string): string {
  const s = new Date(start).toISOString();
  return `${s.slice(0, 10)} ${s.slice(11, 16)}–${new Date(end).toISOString().slice(11, 16)} UTC`;
}

const guestOf = (d: NoticeDetails) => ({ name: d.guestName, email: d.guestEmail });
const who = (d: NoticeDetails) => `${d.guestName} (${d.guestEmail})`;

export function bookedNotice(
  d: NoticeDetails & { start: string; end: string },
): OwnerNotice {
  return {
    subject: `New booking: ${d.guestName}`,
    guest: guestOf(d),
    text: [
      `${who(d)} booked a meeting.`,
      "",
      `When: ${formatWindow(d.start, d.end)}`,
      d.notes ? `Notes: ${d.notes}` : "",
      d.callLink ? `\nCall: ${d.callLink}` : "",
    ]
      .filter(Boolean)
      .join("\n"),
  };
}

export function cancelledNotice(
  d: NoticeDetails & { start: string; end: string },
): OwnerNotice {
  return {
    subject: `Cancelled: ${d.guestName}`,
    guest: guestOf(d),
    text: `${who(d)} cancelled the meeting on ${formatWindow(d.start, d.end)}.`,
  };
}

export function movedNotice(
  d: NoticeDetails & {
    from: { start: string; end: string };
    to: { start: string; end: string };
  },
): OwnerNotice {
  return {
    subject: `Moved: ${d.guestName}`,
    guest: guestOf(d),
    text: [
      `${who(d)} moved the meeting.`,
      "",
      `From: ${formatWindow(d.from.start, d.from.end)}`,
      `To: ${formatWindow(d.to.start, d.to.end)}`,
      d.callLink ? `\nCall: ${d.callLink}` : "",
    ]
      .filter(Boolean)
      .join("\n"),
  };
}

export async function fileOwnerNotice(
  config: Config,
  notice: OwnerNotice,
): Promise<void> {
  const { accountId, inboxId } = await account(config);
  const attachment = notice.calendar && (await upload(config, accountId, "text/calendar", notice.calendar.ics));

  const [created] = await jmap(config, [
    [
      "Email/set",
      {
        accountId,
        create: {
          notice: {
            mailboxIds: { [inboxId]: true },
            receivedAt: new Date().toISOString(),
            from: [{ name: config.schedule.ownerName, email: config.stalwart.senderEmail }],
            to: [{ email: config.schedule.ownerEmail }],
            replyTo: [notice.guest],
            subject: notice.subject,
            bodyValues: { text: { value: notice.text }, ...(notice.html ? { html: { value: notice.html } } : {}) },
            textBody: [{ partId: "text", type: "text/plain" }],
            ...(notice.html ? { htmlBody: [{ partId: "html", type: "text/html" }] } : {}),
            ...(attachment
              ? { attachments: [{ blobId: attachment, type: "application/ics", name: "invite.ics", disposition: "attachment" }] }
              : {}),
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
