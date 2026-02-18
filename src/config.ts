function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required env var: ${name}`);
  return value;
}

function optional(name: string, fallback: string): string {
  return process.env[name] || fallback;
}

export interface Config {
  google: {
    clientId: string;
    clientSecret: string;
    refreshToken: string;
    calendarId: string;
  };
  smtp: {
    host: string;
    port: number;
    user: string;
    pass: string;
    from: string;
  };
  schedule: {
    ownerName: string;
    ownerEmail: string;
    timezone: string;
    workingDays: number[];
    workingHoursStart: string;
    workingHoursEnd: string;
    slotDurationMinutes: number;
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

  const slotDuration = parseInt(optional("SLOT_DURATION_MINUTES", "30"), 10);
  const buffer = parseInt(optional("BUFFER_MINUTES", "15"), 10);
  const maxDays = parseInt(optional("MAX_DAYS_AHEAD", "30"), 10);
  const port = parseInt(optional("PORT", "3000"), 10);

  return {
    google: {
      clientId: required("GOOGLE_CLIENT_ID"),
      clientSecret: required("GOOGLE_CLIENT_SECRET"),
      refreshToken: required("GOOGLE_REFRESH_TOKEN"),
      calendarId: optional("GOOGLE_CALENDAR_ID", "primary"),
    },
    smtp: {
      host: required("SMTP_HOST"),
      port: parseInt(optional("SMTP_PORT", "587"), 10),
      user: required("SMTP_USER"),
      pass: required("SMTP_PASS"),
      from: required("EMAIL_FROM"),
    },
    schedule: {
      ownerName: required("OWNER_NAME"),
      ownerEmail: required("OWNER_EMAIL"),
      timezone: optional("TIMEZONE", "UTC"),
      workingDays,
      workingHoursStart: optional("WORKING_HOURS_START", "09:00"),
      workingHoursEnd: optional("WORKING_HOURS_END", "17:00"),
      slotDurationMinutes: slotDuration,
      bufferMinutes: buffer,
      maxDaysAhead: maxDays,
    },
    port,
  };
}
