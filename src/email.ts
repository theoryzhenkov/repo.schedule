import nodemailer from "nodemailer";
import type { Config } from "./config";

let transporter: nodemailer.Transporter | null = null;

function getTransporter(config: Config): nodemailer.Transporter {
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: config.smtp.host,
      port: config.smtp.port,
      secure: config.smtp.port === 465,
      auth: { user: config.smtp.user, pass: config.smtp.pass },
    });
  }
  return transporter;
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
  const t = getTransporter(config);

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
    t.sendMail({
      from: config.smtp.from,
      to: booking.guestEmail,
      subject: guestSubject,
      text: guestBody,
    }),
    t.sendMail({
      from: config.smtp.from,
      to: config.schedule.ownerEmail,
      subject: ownerSubject,
      text: ownerBody,
    }),
  ]);
}
