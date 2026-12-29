// Named meeting types served at /<slug>: a fixed duration and, optionally,
// their own working days and hours. Hours are UTC, like the global ones.

export interface MeetingType {
  slug: string;
  title: string;
  /** Minutes. */
  duration: number;
  description?: string;
  workingDays?: number[];
  workingHoursStart?: string;
  workingHoursEnd?: string;
}

const RESERVED_SLUGS = ["api", "manage"];
const START_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const END_RE = /^(([01]\d|2[0-3]):[0-5]\d|24:00)$/;

function minutesOf(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

function parseType(raw: unknown, index: number, stepMinutes: number): MeetingType {
  const where = `MEETING_TYPES[${index}]`;
  if (typeof raw !== "object" || raw === null || Array.isArray(raw))
    throw new Error(`${where} must be an object`);
  const t = raw as Record<string, unknown>;

  const { slug, title, duration, description } = t;
  if (typeof slug !== "string" || !/^[a-z0-9-]+$/.test(slug))
    throw new Error(`${where}.slug must match [a-z0-9-]+`);
  if (RESERVED_SLUGS.includes(slug))
    throw new Error(`${where}.slug "${slug}" is reserved`);
  if (typeof title !== "string" || !title.trim())
    throw new Error(`${where}.title must be a non-empty string`);
  if (!Number.isInteger(duration) || (duration as number) <= 0)
    throw new Error(`${where}.duration must be a positive integer`);
  if ((duration as number) % stepMinutes !== 0)
    throw new Error(`${where}.duration must be a multiple of ${stepMinutes}`);
  if (description !== undefined && typeof description !== "string")
    throw new Error(`${where}.description must be a string`);

  const type: MeetingType = {
    slug,
    title: title.trim(),
    duration: duration as number,
    ...(description ? { description } : {}),
  };

  if (t.workingDays !== undefined) {
    const days = t.workingDays;
    if (
      !Array.isArray(days) ||
      days.length === 0 ||
      !days.every((d) => Number.isInteger(d) && d >= 0 && d <= 6)
    )
      throw new Error(`${where}.workingDays must be a list of 0-6`);
    type.workingDays = days as number[];
  }
  for (const key of ["workingHoursStart", "workingHoursEnd"] as const) {
    const value = t[key];
    if (value === undefined) continue;
    const re = key === "workingHoursEnd" ? END_RE : START_RE;
    if (typeof value !== "string" || !re.test(value))
      throw new Error(`${where}.${key} must be HH:MM`);
    type[key] = value;
  }
  return type;
}

/**
 * Parse and validate MEETING_TYPES. `globals` supplies the hours a type
 * inherits, so a half-specified window is checked as a whole.
 */
export function parseMeetingTypes(
  raw: string | undefined,
  stepMinutes: number,
  globals: { workingHoursStart: string; workingHoursEnd: string },
): MeetingType[] {
  if (!raw?.trim()) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("MEETING_TYPES is not valid JSON");
  }
  if (!Array.isArray(parsed)) throw new Error("MEETING_TYPES must be a JSON array");

  const types = parsed.map((t, i) => parseType(t, i, stepMinutes));
  const seen = new Set<string>();
  for (const t of types) {
    if (seen.has(t.slug)) throw new Error(`Duplicate meeting type slug: ${t.slug}`);
    seen.add(t.slug);

    const start = minutesOf(t.workingHoursStart ?? globals.workingHoursStart);
    const rawEnd = minutesOf(t.workingHoursEnd ?? globals.workingHoursEnd);
    const end = rawEnd <= start ? rawEnd + 1440 : rawEnd;
    if (end - start < t.duration)
      throw new Error(`Meeting type ${t.slug}: working hours are shorter than its duration`);
    if ((end - start) % stepMinutes !== 0)
      throw new Error(
        `Meeting type ${t.slug}: working hours must span a multiple of ${stepMinutes} minutes`,
      );
  }
  return types;
}
