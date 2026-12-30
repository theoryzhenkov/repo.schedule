import { loadConfig, zones } from "./config";
import { getEvent, getFreeBusy, putEvent, eventAgent, EventGoneError } from "./calendar";
import { expandAndMergeBusy, isSlotFree, subtractInterval } from "./availability";
import { fileOwnerNotice } from "./email";
import { eventSequence } from "./ical";
import { buildItip } from "./itip";
import { newRoomName } from "./jitsi";
import { linksFor } from "./links";
import { withLock } from "./lock";
import { branding, roomOf, skySvg } from "./meet-branding";
import { mailsFor, ownerNotice } from "./notify";
import { flushOutbox } from "./outbox";
import { guestPlace } from "./place";
import { Store, type Change } from "./store";
import { checkCalendar } from "./watch";
import {
  bookingEvent,
  durationRange,
  findType,
  minutesBetween,
  nextSequence,
  rulesFor,
  validateDuration,
  validateWindow,
  withCurrentTimes,
} from "./booking";
import { verifyBookingToken, type Booking } from "./token";
import type { MeetingType } from "./meeting-types";
import { resolve } from "path";

const config = loadConfig();
const store = config.stateDb ? new Store(config.stateDb) : null;
/** Who mails a new booking's guest. Existing events keep the agent they name. */
const AGENT = store ? "CLIENT" : "SERVER";

const PUBLIC_DIR = resolve(import.meta.dir, "..", "public");

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function error(message: string, status = 400): Response {
  return json({ error: message }, status);
}

const LINK_INVALID = "This link is invalid or has expired.";
const BOOKING_GONE = "This booking no longer exists.";
const BOOKING_CANCELLED = "This booking was cancelled and cannot be rescheduled.";

/** Parsed JSON object body, or the error response to send instead. */
async function readBody(req: Request): Promise<Record<string, any> | Response> {
  const contentLength = parseInt(req.headers.get("content-length") || "0", 10);
  if (contentLength > 10_000) return error("Request body too large", 413);
  try {
    const body = await req.json();
    if (typeof body !== "object" || body === null || Array.isArray(body))
      return error("Invalid JSON body");
    return body;
  } catch {
    return error("Invalid JSON body");
  }
}

/** What the page needs to run for a meeting type (or the untyped page). */
function pageConfig(type?: MeetingType) {
  const rules = rulesFor(config, type);
  const { min, max } = durationRange(config, type);
  return {
    ownerName: config.schedule.ownerName,
    timezone: config.schedule.timezone,
    place: config.schedule.place,
    ...rules,
    type: type
      ? { slug: type.slug, title: type.title, description: type.description ?? null }
      : null,
    slotDurations: type ? [type.duration] : config.schedule.slotDurations,
    slotStepMinutes: config.schedule.slotStepMinutes,
    bufferMinutes: config.schedule.bufferMinutes,
    minDuration: min,
    maxDuration: max,
    maxDaysAhead: config.schedule.maxDaysAhead,
  };
}

/** Whether [start, end) is free in the owner's calendars, buffers included. */
async function slotIsFree(
  start: Date,
  end: Date,
  ignore?: { start: string; end: string },
): Promise<boolean> {
  const pad = config.schedule.bufferMinutes * 60_000;
  const from = new Date(start.getTime() - pad);
  const to = new Date(end.getTime() + pad);
  from.setUTCHours(0, 0, 0, 0);
  to.setUTCHours(24, 0, 0, 0);
  const busy = await getFreeBusy(config, from.toISOString(), to.toISOString());
  return isSlotFree(busy, config.schedule.bufferMinutes, start, end, ignore);
}

function flush(): void {
  if (store) flushOutbox(config, store).catch((e) => console.error("Outbox failed:", e));
}

/**
 * Write a guest's change to the calendar, then send the mail it causes. With a
 * store, the intent is recorded first: if the write's outcome is lost, the
 * calendar check settles it (see watch.ts).
 */
async function applyChange(
  change: Change,
  mode: "create" | "update",
  etag?: string,
): Promise<void> {
  const { booking, sequence, status, agent } = change.after;
  const cancelled = status === "CANCELLED";
  const event = bookingEvent(config, booking, {
    ...(cancelled ? {} : linksFor(config, booking)),
    cancelled,
    sequence,
    agent,
  });
  store?.begin(change);
  await putEvent(config, booking.id, event, mode, etag);
  if (!store) {
    await fileOwnerNotice(config, ownerNotice(config, change)).catch((e) =>
      console.error("Owner notice failed:", e),
    );
    return;
  }
  try {
    store.commit(change, mailsFor(config, change));
  } catch (e) {
    // The booking stands; the recorded intent gets its mail sent later.
    console.error(`Recording booking ${booking.id} failed:`, e);
  }
  flush();
}

function openToken(token: unknown): Booking | null {
  if (!config.manage || typeof token !== "string") return null;
  return verifyBookingToken(config.manage.secret, token);
}

/** The booking as a calendar file, for a guest whose email has not arrived. */
async function handleInviteFile(token: string | null): Promise<Response> {
  const link = openToken(token);
  if (!link) return error(LINK_INVALID, 403);
  try {
    const state = await getEvent(config, link.id);
    if (state.status === "CANCELLED") return error("This booking was cancelled.", 410);
    const booking = withCurrentTimes(link, state);
    const event = bookingEvent(config, booking, linksFor(config, booking));
    return new Response(buildItip("PUBLISH", { ...event, sequence: state.sequence }), {
      headers: {
        "Content-Type": "text/calendar; charset=utf-8; method=PUBLISH",
        "Content-Disposition": 'attachment; filename="invite.ics"',
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    if (e instanceof EventGoneError) return error(BOOKING_GONE, 410);
    console.error("Invite file error:", e);
    return error("Failed to load booking", 500);
  }
}

let fontUrl: Promise<string> | null = null;
/** The display face as a data: URL, read once. */
function displayFont(): Promise<string> {
  fontUrl ??= Bun.file(resolve(PUBLIC_DIR, "fonts/departure-mono-latin-400-normal.woff2"))
    .bytes()
    .then((b) => `data:font/woff2;base64,${Buffer.from(b).toString("base64")}`);
  return fontUrl;
}

function handleMeetBranding(fqn: string | null): Response {
  const room = roomOf(fqn);
  const publicUrl = config.manage?.publicUrl ?? "https://schedule.theor.net";
  const res = json(branding(publicUrl, room, room && store ? store.byRoom(room) : null));
  if (config.jitsi) res.headers.set("Access-Control-Allow-Origin", new URL(config.jitsi.url).origin);
  res.headers.set("Cache-Control", "no-store");
  return res;
}

async function handleMeetSky(name: string): Promise<Response> {
  const room = roomOf(name);
  const row = room && store ? store.byRoom(room) : null;
  if (!row || row.status !== "CONFIRMED") return error("Not found", 404);
  const svg = skySvg({
    start: Date.parse(row.booking.start),
    end: Date.parse(row.booking.end),
    guest: row.guestPlace,
    owner: config.schedule.place,
    ownerName: config.schedule.ownerName,
    font: await displayFont(),
  });
  return new Response(svg, {
    headers: { "Content-Type": "image/svg+xml", "Cache-Control": "private, max-age=3600" },
  });
}

async function handleBook(req: Request): Promise<Response> {
  const body = await readBody(req);
  if (body instanceof Response) return body;

  const slot = typeof body.slot === "string" ? body.slot.trim() : "";
  const name = typeof body.name === "string" ? body.name.trim().slice(0, 200) : "";
  const email = typeof body.email === "string" ? body.email.trim().slice(0, 200) : "";
  const notes = typeof body.notes === "string" ? body.notes.trim().slice(0, 2000) : "";
  const duration = body.duration;
  if (!slot || !name || !email || !duration) {
    return error("Missing required fields: slot, duration, name, email");
  }

  const type = findType(config, body.type);
  if (body.type !== undefined && !type) return error("Unknown meeting type", 404);

  const durationError = validateDuration(config, type, duration);
  if (durationError) return error(durationError);

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return error("Invalid email address");
  }

  const slotStart = new Date(slot);
  const slotEnd = new Date(slotStart.getTime() + duration * 60_000);
  const windowError = validateWindow(config, rulesFor(config, type), slotStart, slotEnd);
  if (windowError) return error(windowError);

  try {
    // Re-check availability to prevent double-booking
    if (!(await slotIsFree(slotStart, slotEnd))) {
      return error(
        "This slot is no longer available. Please choose another time.",
        409,
      );
    }

    const booking: Booking = {
      id: crypto.randomUUID(),
      name,
      email,
      notes: notes || undefined,
      type: type?.slug,
      start: slotStart.toISOString(),
      end: slotEnd.toISOString(),
      room: config.jitsi ? newRoomName() : undefined,
    };
    await withLock(booking.id, () =>
      applyChange(
        {
          kind: "booked",
          by: "guest",
          after: {
            booking,
            guestPlace: guestPlace(body.timeZone, zones),
            sequence: eventSequence(),
            status: "CONFIRMED",
            agent: AGENT,
          },
        },
        "create",
      ),
    );

    return json({
      success: true,
      message: "Booking confirmed!",
      manageUrl: linksFor(config, booking).manageUrl ?? null,
    });
  } catch (e) {
    console.error("Booking error:", e);
    return error("Failed to create booking", 500);
  }
}

async function handleCancel(req: Request): Promise<Response> {
  const body = await readBody(req);
  if (body instanceof Response) return body;
  const link = openToken(body.token);
  if (!link) return error(LINK_INVALID, 403);
  return withLock(link.id, () => cancel(link, body));
}

/** The guest's place: from this request, else as they last reported it. */
function placeFor(id: string, timeZone: unknown) {
  return guestPlace(timeZone, zones) ?? store?.get(id)?.guestPlace ?? null;
}

/** SEQUENCE above both the stored event's and the last one the guest was sent. */
function sequenceAfter(id: string, stored: number): number {
  return nextSequence(Math.max(stored, store?.get(id)?.sequence ?? 0));
}

async function cancel(link: Booking, body: Record<string, any>): Promise<Response> {
  try {
    const state = await getEvent(config, link.id);
    if (state.status === "CANCELLED")
      return json({ success: true, message: "Booking cancelled." });

    await applyChange(
      {
        kind: "cancelled",
        by: "guest",
        after: {
          booking: withCurrentTimes(link, state),
          guestPlace: placeFor(link.id, body.timeZone),
          sequence: sequenceAfter(link.id, state.sequence),
          status: "CANCELLED",
          agent: eventAgent(state, link.email) ?? AGENT,
        },
      },
      "update",
      state.etag,
    );
    return json({ success: true, message: "Booking cancelled." });
  } catch (e) {
    if (e instanceof EventGoneError) return error(BOOKING_GONE, 410);
    console.error("Cancel error:", e);
    return error("Failed to cancel booking", 500);
  }
}

async function handleReschedule(req: Request): Promise<Response> {
  const body = await readBody(req);
  if (body instanceof Response) return body;
  const link = openToken(body.token);
  if (!link) return error(LINK_INVALID, 403);
  if (typeof body.slot !== "string") return error("Missing required field: slot");
  return withLock(link.id, () => reschedule(link, body));
}

async function reschedule(link: Booking, body: Record<string, any>): Promise<Response> {
  try {
    const state = await getEvent(config, link.id);
    if (state.status === "CANCELLED") return error(BOOKING_CANCELLED, 409);

    // The calendar is the truth: the owner may have moved or resized the
    // event since the link was made. A meeting type dropped from the config
    // falls back to the global days and hours.
    const current = withCurrentTimes(link, state);
    const type = findType(config, current.type);
    const slotStart = new Date(body.slot.trim());
    const slotEnd = new Date(
      slotStart.getTime() + minutesBetween(current.start, current.end) * 60_000,
    );
    const windowError = validateWindow(config, rulesFor(config, type), slotStart, slotEnd);
    if (windowError) return error(windowError);

    const own = { start: current.start, end: current.end };
    if (!(await slotIsFree(slotStart, slotEnd, own))) {
      return error(
        "This slot is no longer available. Please choose another time.",
        409,
      );
    }

    const moved: Booking = {
      ...current,
      start: slotStart.toISOString(),
      end: slotEnd.toISOString(),
    };
    await applyChange(
      {
        kind: "moved",
        by: "guest",
        previous: own,
        after: {
          booking: moved,
          guestPlace: placeFor(moved.id, body.timeZone),
          sequence: sequenceAfter(moved.id, state.sequence),
          status: "CONFIRMED",
          agent: eventAgent(state, moved.email) ?? AGENT,
        },
      },
      "update",
      state.etag,
    );
    return json({
      success: true,
      message: "Booking moved!",
      start: moved.start,
      end: moved.end,
      manageUrl: linksFor(config, moved).manageUrl ?? null,
    });
  } catch (e) {
    if (e instanceof EventGoneError) return error(BOOKING_GONE, 410);
    console.error("Reschedule error:", e);
    return error("Failed to reschedule booking", 500);
  }
}

/** Paths that serve the page: root, /manage and /<meeting type slug>. */
function isPagePath(pathname: string): boolean {
  if (pathname === "/") return true;
  if (pathname === "/manage") return config.manage !== null;
  return config.schedule.meetingTypes.some((t) => `/${t.slug}` === pathname);
}

const server = Bun.serve({
  port: config.port,
  async fetch(req) {
    const url = new URL(req.url);

    // API routes
    if (url.pathname === "/api/config" && req.method === "GET") {
      const slug = url.searchParams.get("type");
      const type = findType(config, slug ?? undefined);
      if (slug && !type) return error("Unknown meeting type", 404);
      return json(pageConfig(type));
    }

    if (url.pathname === "/api/manage" && req.method === "GET") {
      const link = openToken(url.searchParams.get("t"));
      if (!link) return error(LINK_INVALID, 403);
      try {
        const state = await getEvent(config, link.id);
        const type = findType(config, link.type);
        return json({
          booking: {
            name: link.name,
            start: state.start,
            end: state.end,
            title: type?.title ?? "Meeting",
            cancelled: state.status === "CANCELLED",
          },
          config: pageConfig(type),
        });
      } catch (e) {
        if (e instanceof EventGoneError) return error(BOOKING_GONE, 410);
        console.error("Manage error:", e);
        return error("Failed to load booking", 500);
      }
    }

    if (url.pathname === "/api/busy" && req.method === "GET") {
      const from = url.searchParams.get("from");
      const to = url.searchParams.get("to");
      if (!from || !to) return error("Missing from/to parameters");

      const dateRe = /^\d{4}-\d{2}-\d{2}$/;
      if (!dateRe.test(from) || !dateRe.test(to))
        return error("Invalid date format. Use YYYY-MM-DD.");

      const fromDate = new Date(`${from}T00:00:00Z`);
      const toDateExcl = new Date(`${to}T00:00:00Z`);
      toDateExcl.setUTCDate(toDateExcl.getUTCDate() + 1); // exclusive upper bound
      if (isNaN(fromDate.getTime()) || isNaN(toDateExcl.getTime()))
        return error("Invalid dates");

      const daySpan =
        (toDateExcl.getTime() - fromDate.getTime()) / (1000 * 60 * 60 * 24);
      if (daySpan < 0 || daySpan > 8) return error("Max 7-day range allowed");

      try {
        let busy = await getFreeBusy(
          config,
          fromDate.toISOString(),
          toDateExcl.toISOString(),
        );
        // A guest moving their booking may pick its own current time.
        const link = openToken(url.searchParams.get("t"));
        if (link) {
          const state = await getEvent(config, link.id).catch(() => null);
          if (state && state.status !== "CANCELLED")
            busy = subtractInterval(busy, state);
        }
        const merged = expandAndMergeBusy(busy, config.schedule.bufferMinutes);
        return json({ from, to, busyPeriods: merged });
      } catch (e) {
        console.error("Busy error:", e);
        return error("Failed to fetch busy periods", 500);
      }
    }

    if (url.pathname === "/api/book" && req.method === "POST") return handleBook(req);
    if (url.pathname === "/api/cancel" && req.method === "POST" && config.manage)
      return handleCancel(req);
    if (url.pathname === "/api/reschedule" && req.method === "POST" && config.manage)
      return handleReschedule(req);

    if (url.pathname === "/api/invite.ics" && req.method === "GET" && config.manage)
      return handleInviteFile(url.searchParams.get("t"));
    if (url.pathname === "/api/meet-branding" && req.method === "GET")
      return handleMeetBranding(url.searchParams.get("conferenceFqn"));
    const sky = /^\/api\/meet-sky\/([a-z0-9]+)\.svg$/.exec(url.pathname);
    if (sky && req.method === "GET") return handleMeetSky(sky[1]);

    // Static file serving
    const filePath = isPagePath(url.pathname) ? "/index.html" : url.pathname;
    const resolved = resolve(PUBLIC_DIR, "." + filePath);
    if (!resolved.startsWith(PUBLIC_DIR)) {
      return new Response("Forbidden", { status: 403 });
    }
    const file = Bun.file(resolved);
    if (await file.exists()) {
      return new Response(file);
    }

    return new Response("Not found", { status: 404 });
  },
});

console.log(`schedule.theor.net running on http://localhost:${server.port}`);

if (store) {
  const CHECK_MS = 60_000;
  const FLUSH_MS = 15_000;
  let stopping = false;
  let timer: Timer;
  const check = async () => {
    try {
      await checkCalendar(config, store);
      store.prune();
    } catch (e) {
      console.error("Calendar check failed:", e);
    }
    flush();
    if (!stopping) timer = setTimeout(check, CHECK_MS);
  };
  timer = setTimeout(check, 1000);
  const flusher = setInterval(flush, FLUSH_MS);

  const stop = async () => {
    if (stopping) return;
    stopping = true;
    clearTimeout(timer);
    clearInterval(flusher);
    // Let requests finish. Mail left in the outbox goes out after the restart.
    await Promise.race([server.stop(), Bun.sleep(8000)]);
    process.exit(0);
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
}
