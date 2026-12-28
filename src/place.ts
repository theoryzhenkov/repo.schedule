// Where the owner is, for the page's daylight and local-time axis.
//
// OWNER_TIMEZONE (an IANA zone) is enough: the city name and coordinates come
// from the zone's principal city in tzdata (public/zones.json). OWNER_CITY,
// OWNER_LAT and OWNER_LON override them, e.g. when travelling to a city that
// shares a zone with a bigger one. Without OWNER_TIMEZONE the page shows UTC.

export interface Place {
  city: string;
  timeZone: string;
  lat: number;
  lon: number;
}

export type Zones = Record<string, [number, number]>;

/** "America/Argentina/Buenos_Aires" -> "Buenos Aires" */
export function cityOf(timeZone: string): string {
  return (timeZone.split("/").pop() ?? timeZone).replace(/_/g, " ");
}

function isZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone });
    return true;
  } catch {
    return false;
  }
}

/**
 * The guest's place from the zone their browser reports; null when it is
 * missing, malformed or plain UTC. A valid zone without known coordinates
 * gets its sun from the UTC offset alone, as on the page.
 */
export function guestPlace(raw: unknown, zones: Zones, now = new Date()): Place | null {
  if (typeof raw !== "string" || raw.length > 64 || !/^[A-Za-z_]+(\/[A-Za-z0-9_+-]+)+$/.test(raw)) return null;
  if (raw === "Etc/UTC" || !isZone(raw)) return null;
  const known = zones[raw];
  if (known) return { city: cityOf(raw), timeZone: raw, lat: known[0], lon: known[1] };
  const name = new Intl.DateTimeFormat("en-GB", { timeZone: raw, timeZoneName: "longOffset" })
    .formatToParts(now)
    .find((p) => p.type === "timeZoneName")!.value;
  const m = /([+-])(\d{2}):(\d{2})/.exec(name);
  const hours = m ? (m[1] === "-" ? -1 : 1) * (+m[2] + +m[3] / 60) : 0;
  return { city: cityOf(raw), timeZone: raw, lat: 30, lon: hours * 15 };
}

function coordinate(name: string, raw: string, limit: number): number {
  const n = Number(raw);
  if (raw.trim() === "" || !Number.isFinite(n) || Math.abs(n) > limit)
    throw new Error(`Invalid ${name}: ${raw}`);
  return n;
}

export function resolvePlace(raw: Record<string, string | undefined>, zones: Zones): Place | null {
  // An empty value (OWNER_LAT= in an env file) counts as unset.
  const get = (k: string) => raw[k]?.trim() || undefined;
  const env = { OWNER_TIMEZONE: get("OWNER_TIMEZONE"), OWNER_CITY: get("OWNER_CITY"), OWNER_LAT: get("OWNER_LAT"), OWNER_LON: get("OWNER_LON") };
  const timeZone = env.OWNER_TIMEZONE;
  if (!timeZone) return null;
  if (!isZone(timeZone)) throw new Error(`Invalid OWNER_TIMEZONE: ${timeZone}`);

  const hasLat = env.OWNER_LAT !== undefined, hasLon = env.OWNER_LON !== undefined;
  if (hasLat !== hasLon) throw new Error("Set both OWNER_LAT and OWNER_LON, or neither");
  const known = zones[timeZone];
  if (!hasLat && !known)
    throw new Error(`No coordinates for ${timeZone}; set OWNER_LAT and OWNER_LON`);

  const [lat, lon] = hasLat
    ? [coordinate("OWNER_LAT", env.OWNER_LAT!, 90), coordinate("OWNER_LON", env.OWNER_LON!, 180)]
    : known!;
  return { city: env.OWNER_CITY || cityOf(timeZone), timeZone, lat, lon };
}
