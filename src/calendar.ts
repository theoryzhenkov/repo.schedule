import type { Config } from "./config";

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const CALENDAR_API = "https://www.googleapis.com/calendar/v3";

let cachedToken: { accessToken: string; expiresAt: number } | null = null;

async function getAccessToken(config: Config): Promise<string> {
  if (cachedToken && Date.now() < cachedToken.expiresAt - 60_000) {
    return cachedToken.accessToken;
  }

  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: config.google.clientId,
      client_secret: config.google.clientSecret,
      refresh_token: config.google.refreshToken,
      grant_type: "refresh_token",
    }),
  });

  if (!res.ok) {
    throw new Error(`Token refresh failed: ${res.status} ${await res.text()}`);
  }

  const data = (await res.json()) as {
    access_token: string;
    expires_in: number;
  };
  cachedToken = {
    accessToken: data.access_token,
    expiresAt: Date.now() + data.expires_in * 1000,
  };
  return cachedToken.accessToken;
}

export interface BusyPeriod {
  start: string;
  end: string;
}

export async function getFreeBusy(
  config: Config,
  timeMin: string,
  timeMax: string,
): Promise<BusyPeriod[]> {
  const token = await getAccessToken(config);
  const res = await fetch(`${CALENDAR_API}/freeBusy`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      timeMin,
      timeMax,
      timeZone: config.schedule.timezone,
      items: config.google.calendarIds.map((id) => ({ id })),
    }),
  });

  if (!res.ok) {
    throw new Error(`FreeBusy query failed: ${res.status} ${await res.text()}`);
  }

  const data = (await res.json()) as {
    calendars: Record<string, { busy: BusyPeriod[] }>;
  };
  // Merge busy periods from all calendars
  const allBusy: BusyPeriod[] = [];
  for (const cal of Object.values(data.calendars)) {
    allBusy.push(...(cal.busy ?? []));
  }
  return allBusy;
}

export interface CreateEventParams {
  summary: string;
  description: string;
  startTime: string;
  endTime: string;
  attendeeEmail: string;
}

export async function createEvent(
  config: Config,
  params: CreateEventParams,
): Promise<{ htmlLink: string }> {
  const token = await getAccessToken(config);
  const res = await fetch(
    `${CALENDAR_API}/calendars/${encodeURIComponent(config.google.primaryCalendarId)}/events?sendUpdates=all`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        summary: params.summary,
        description: params.description,
        start: {
          dateTime: params.startTime,
          timeZone: config.schedule.timezone,
        },
        end: { dateTime: params.endTime, timeZone: config.schedule.timezone },
        attendees: [
          { email: config.schedule.ownerEmail },
          { email: params.attendeeEmail },
        ],
      }),
    },
  );

  if (!res.ok) {
    throw new Error(`Create event failed: ${res.status} ${await res.text()}`);
  }

  return (await res.json()) as { htmlLink: string };
}
