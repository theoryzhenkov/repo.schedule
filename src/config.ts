function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required env var: ${name}`);
  return value;
}

function optional(name: string, fallback: string): string {
  return process.env[name] ?? fallback;
}

export interface Config {
  google: {
    clientId: string;
    clientSecret: string;
    refreshToken: string;
    calendarIds: string[];
    primaryCalendarId: string;
  };
  resendApiKey: string;
  emailFrom: string;
  schedule: {
    ownerName: string;
    ownerEmail: string;
    timezone: string;
    workingDays: number[];
    workingHoursStart: string;
    workingHoursEnd: string;
    slotDurations: number[];
    slotStepMinutes: number;
    bufferMinutes: number;
    maxDaysAhead: number;
  };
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

  const timeRegex = /^([01]\d|2[0-3]):[0-5]\d$/;
  const workingHoursStart = optional("WORKING_HOURS_START", "09:00");
  const workingHoursEnd = optional("WORKING_HOURS_END", "17:00");
  if (!timeRegex.test(workingHoursStart))
    throw new Error(`Invalid WORKING_HOURS_START: ${workingHoursStart}`);
  if (!timeRegex.test(workingHoursEnd))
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
  const buffer = parseInt(optional("BUFFER_MINUTES", "15"), 10);
  if (isNaN(buffer) || buffer < 0)
    throw new Error("BUFFER_MINUTES must be >= 0");
  const maxDays = parseInt(optional("MAX_DAYS_AHEAD", "30"), 10);
  const port = parseInt(optional("PORT", "3000"), 10);

  return {
    google: {
      clientId: required("GOOGLE_CLIENT_ID"),
      clientSecret: required("GOOGLE_CLIENT_SECRET"),
      refreshToken: required("GOOGLE_REFRESH_TOKEN"),
      calendarIds: required("GOOGLE_CALENDAR_IDS")
        .split(",")
        .map((id) => id.trim()),
      primaryCalendarId: optional("GOOGLE_PRIMARY_CALENDAR_ID", "primary"),
    },
    resendApiKey: required("RESEND_API_KEY"),
    emailFrom: required("EMAIL_FROM"),
    schedule: {
      ownerName: required("OWNER_NAME"),
      ownerEmail: required("OWNER_EMAIL"),
      timezone: optional("TIMEZONE", "UTC"),
      workingDays,
      workingHoursStart,
      workingHoursEnd,
      slotDurations,
      slotStepMinutes: slotStep,
      bufferMinutes: buffer,
      maxDaysAhead: maxDays,
    },
    port,
  };
}
