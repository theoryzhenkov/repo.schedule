import type { JitsiConfig } from "./jitsi";
import { parseMeetingTypes, type MeetingType } from "./meeting-types";
import { resolvePlace, type Place, type Zones } from "./place";
import zonesJson from "../public/zones.json";

export const zones = zonesJson as unknown as Zones;

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required env var: ${name}`);
  return value;
}

/** Collection URLs must end in "/" so event paths resolve inside them. */
function collectionUrl(raw: string): string {
  const url = new URL(raw.trim());
  if (!url.pathname.endsWith("/")) url.pathname += "/";
  return url.toString();
}

function optional(name: string, fallback: string): string {
  return process.env[name] ?? fallback;
}

/** Minutes before the start, from a comma list; empty means no reminders. */
export function parseReminderMinutes(raw: string): number[] {
  return raw
    .split(",")
    .map((r) => r.trim())
    .filter(Boolean)
    .map((r) => {
      const n = Number(r);
      if (!Number.isInteger(n) || n <= 0)
        throw new Error(`Invalid reminder minutes: ${r}`);
      return n;
    });
}

export interface Config {
  gateway: {
    /** Base URL of the mail and calendar gateway, e.g. http://host.docker.internal:8096/ */
    url: string;
    /** Gateway calendar ID that bookings are written to. */
    calendar: string;
    /** Gateway calendar IDs whose busy windows block slots; includes calendar. */
    busyCalendars: string[];
    /** ZITADEL issuer URL for client_credentials tokens. */
    issuer: string;
    clientId: string;
    clientSecret: string;
    /** ZITADEL project ID expected as token audience by the gateway. */
    audience: string;
  };
  schedule: {
    ownerName: string;
    ownerEmail: string;
    timezone: string;
    workingDays: number[];
    workingHoursStart: string;
    workingHoursEnd: string;
    slotDurations: number[];
    /** Longest call a guest may pick when no meeting type fixes the length. */
    maxDurationMinutes: number;
    slotStepMinutes: number;
    bufferMinutes: number;
    maxDaysAhead: number;
    meetingTypes: MeetingType[];
    /** One display alarm per value, minutes before the start. */
    reminderMinutes: number[];
    /** Where the owner is, for the page's daylight axis; null shows UTC. */
    place: Place | null;
  };
  /** Signed reschedule/cancel links; bookings get none without it. */
  manage: { secret: string; publicUrl: string } | null;
  /** Self-hosted Jitsi for call links; bookings get none without it. */
  jitsi: JitsiConfig | null;
  /**
   * SQLite file for the app's own state. With it the app mails guests its own
   * invitations and watches for the owner's edits; without it Stalwart sends
   * its plain ones and the app keeps no state.
   */
  stateDb: string | null;
  port: number;
}

export function loadConfig(): Config {
  const workingDays = optional("WORKING_DAYS", "1,2,3,4,5")
    .split(",")
    .map((d) => {
      const n = parseInt(d.trim(), 10);
      if (isNaN(n) || n < 0 || n > 6)
        throw new Error(`Invalid working day: ${d}`);
      return n;
    });

  const startRegex = /^([01]\d|2[0-3]):[0-5]\d$/;
  const endRegex = /^(([01]\d|2[0-3]):[0-5]\d|24:00)$/;
  const workingHoursStart = optional("WORKING_HOURS_START", "09:00");
  const workingHoursEnd = optional("WORKING_HOURS_END", "17:00");
  if (!startRegex.test(workingHoursStart))
    throw new Error(`Invalid WORKING_HOURS_START: ${workingHoursStart}`);
  if (!endRegex.test(workingHoursEnd))
    throw new Error(`Invalid WORKING_HOURS_END: ${workingHoursEnd}`);

  const slotDurations = optional("SLOT_DURATIONS", "15,30,45,60")
    .split(",")
    .map((d) => {
      const n = parseInt(d.trim(), 10);
      if (isNaN(n) || n < 5) throw new Error(`Invalid slot duration: ${d}`);
      return n;
    });
  const slotStep = parseInt(optional("SLOT_STEP_MINUTES", "15"), 10);
  if (isNaN(slotStep) || slotStep < 5)
    throw new Error("SLOT_STEP_MINUTES must be >= 5");
  const maxDuration = Number(optional("MAX_DURATION_MINUTES", "480"));
  if (!Number.isInteger(maxDuration) || maxDuration < Math.min(...slotDurations) || maxDuration % slotStep !== 0)
    throw new Error("MAX_DURATION_MINUTES must be a multiple of SLOT_STEP_MINUTES, and at least the shortest slot");
  const buffer = parseInt(optional("BUFFER_MINUTES", "15"), 10);
  if (isNaN(buffer) || buffer < 0)
    throw new Error("BUFFER_MINUTES must be >= 0");
  const maxDays = parseInt(optional("MAX_DAYS_AHEAD", "30"), 10);
  const port = parseInt(optional("PORT", "3000"), 10);
  const gatewayUrl = collectionUrl(required("GATEWAY_URL"));
  const calendar = optional("GATEWAY_CALENDAR", "personal").trim();

  return {
    gateway: {
      url: gatewayUrl,
      calendar,
      busyCalendars: [
        ...new Set([
          calendar,
          ...optional("GATEWAY_BUSY_CALENDARS", "")
            .split(",")
            .map((c) => c.trim())
            .filter(Boolean),
        ]),
      ],
      issuer: required("ZITADEL_ISSUER").trim().replace(/\/+$/, ""),
      clientId: required("ZITADEL_CLIENT_ID").trim(),
      clientSecret: required("ZITADEL_CLIENT_SECRET").trim(),
      audience: optional("GATEWAY_AUDIENCE", "gateway").trim(),
    },
    schedule: {
      ownerName: required("OWNER_NAME"),
      ownerEmail: required("OWNER_EMAIL"),
      timezone: optional("TIMEZONE", "UTC"),
      workingDays,
      workingHoursStart,
      workingHoursEnd,
      slotDurations,
      maxDurationMinutes: maxDuration,
      slotStepMinutes: slotStep,
      bufferMinutes: buffer,
      maxDaysAhead: maxDays,
      meetingTypes: parseMeetingTypes(process.env.MEETING_TYPES, slotStep, {
        workingHoursStart,
        workingHoursEnd,
      }),
      reminderMinutes: parseReminderMinutes(optional("REMINDER_MINUTES", "60")),
      place: resolvePlace(process.env, zones),
    },
    manage: process.env.BOOKING_TOKEN_SECRET
      ? {
          secret: process.env.BOOKING_TOKEN_SECRET,
          publicUrl: optional("PUBLIC_URL", "https://schedule.theor.net").replace(
            /\/+$/,
            "",
          ),
        }
      : null,
    jitsi:
      process.env.JITSI_URL && process.env.JITSI_JWT_SECRET
        ? {
            url: required("JITSI_URL"),
            appId: required("JITSI_APP_ID"),
            secret: required("JITSI_JWT_SECRET"),
          }
        : null,
    stateDb: optional("STATE_DB", "").trim() || null,
    port,
  };
}
