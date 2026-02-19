import type { Config } from "./config";

const RESEND_API = "https://api.resend.com/emails";

async function send(
  apiKey: string,
  from: string,
  to: string,
  subject: string,
  text: string,
): Promise<void> {
  const res = await fetch(RESEND_API, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ from, to, subject, text }),
  });

  if (!res.ok) {
    throw new Error(`Resend API error: ${res.status} ${await res.text()}`);
  }
}

interface BookingDetails {
  guestName: string;
  guestEmail: string;
  date: string;
  timeDisplay: string;
  notes?: string;
}

export async function sendConfirmations(
  config: Config,
  booking: BookingDetails,
): Promise<void> {
  const guestSubject = `Booking confirmed with ${config.schedule.ownerName}`;
  const guestBody = [
    `Hi ${booking.guestName},`,
    "",
    `Your meeting with ${config.schedule.ownerName} is confirmed.`,
    "",
    `Date: ${booking.date}`,
    `Time: ${booking.timeDisplay} UTC`,
    booking.notes ? `Notes: ${booking.notes}` : "",
    "",
    "A calendar invite has been sent separately.",
  ]
    .filter(Boolean)
    .join("\n");

  const ownerSubject = `New booking: ${booking.guestName}`;
  const ownerBody = [
    `${booking.guestName} (${booking.guestEmail}) booked a meeting.`,
    "",
    `Date: ${booking.date}`,
    `Time: ${booking.timeDisplay} UTC`,
    booking.notes ? `Notes: ${booking.notes}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  await Promise.all([
    send(
      config.resendApiKey,
      config.emailFrom,
      booking.guestEmail,
      guestSubject,
      guestBody,
    ),
    send(
      config.resendApiKey,
      config.emailFrom,
      config.schedule.ownerEmail,
      ownerSubject,
      ownerBody,
    ),
  ]);
}
