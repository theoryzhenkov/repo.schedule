// RFC 5322 / MIME assembly for the app's own mail. An invitation is laid out
// as Stalwart lays out its iMIP mail, so calendar clients find the request
// where they expect it:
//
//   multipart/mixed
//     multipart/alternative
//       text/plain
//       text/html
//       text/calendar; method=REQUEST|CANCEL
//     application/ics (invite.ics, attachment)

export interface Address {
  name?: string;
  email: string;
}

export interface MailParts {
  from: Address;
  to: Address;
  replyTo?: Address;
  subject: string;
  text: string;
  html: string;
  /** iTIP body and its METHOD; omitted for plain notices. */
  calendar?: { ics: string; method: "REQUEST" | "CANCEL" };
  date?: Date;
  /** Domain for Message-ID and boundaries. */
  domain: string;
}

const CRLF = "\r\n";

/** Base64 body wrapped at 76 characters. */
function base64(text: string): string {
  return Buffer.from(text, "utf8").toString("base64").replace(/.{76}(?=.)/g, `$&${CRLF}`);
}

/** RFC 2047 encoded word when the text is not plain ASCII. */
export function encodeHeader(text: string): string {
  const clean = text.replace(/[\r\n]+/g, " ");
  return /^[\x20-\x7e]*$/.test(clean) ? clean : `=?UTF-8?B?${Buffer.from(clean, "utf8").toString("base64")}?=`;
}

export function formatAddress(a: Address): string {
  const email = a.email.replace(/[\r\n<>]/g, "");
  if (!a.name) return `<${email}>`;
  const name = a.name.replace(/[\r\n]+/g, " ");
  return /^[\x20-\x7e]*$/.test(name) ? `"${name.replace(/["\\]/g, "")}" <${email}>` : `${encodeHeader(name)} <${email}>`;
}

function part(headers: string[], body: string): string {
  return [...headers, "", body].join(CRLF);
}

function multipart(type: string, boundary: string, parts: string[]): string {
  return [
    `Content-Type: ${type}; boundary="${boundary}"`,
    "",
    ...parts.flatMap((p) => [`--${boundary}`, p]),
    `--${boundary}--`,
  ].join(CRLF);
}

export function buildMessage(m: MailParts, id: string = crypto.randomUUID()): string {
  const b = (n: string) => `=_${n}_${id.replace(/-/g, "")}`;
  const alternatives = [
    part(["Content-Type: text/plain; charset=utf-8", "Content-Transfer-Encoding: base64"], base64(m.text)),
    part(["Content-Type: text/html; charset=utf-8", "Content-Transfer-Encoding: base64"], base64(m.html)),
    ...(m.calendar
      ? [part([`Content-Type: text/calendar; charset=utf-8; method=${m.calendar.method}`, "Content-Transfer-Encoding: base64"], base64(m.calendar.ics))]
      : []),
  ];
  const alternative = multipart("multipart/alternative", b("alt"), alternatives);
  const body = m.calendar
    ? multipart("multipart/mixed", b("mix"), [
        alternative,
        part(
          [
            'Content-Type: application/ics; name="invite.ics"',
            'Content-Disposition: attachment; filename="invite.ics"',
            "Content-Transfer-Encoding: base64",
          ],
          base64(m.calendar.ics),
        ),
      ])
    : alternative;
  const headers = [
    `From: ${formatAddress(m.from)}`,
    `To: ${formatAddress(m.to)}`,
    ...(m.replyTo ? [`Reply-To: ${formatAddress(m.replyTo)}`] : []),
    `Subject: ${encodeHeader(m.subject)}`,
    `Date: ${(m.date ?? new Date()).toUTCString().replace("GMT", "+0000")}`,
    `Message-ID: <${id}@${m.domain}>`,
    "MIME-Version: 1.0",
  ];
  return headers.join(CRLF) + CRLF + body + CRLF;
}
