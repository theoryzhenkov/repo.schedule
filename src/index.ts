import { loadConfig } from "./config";
import { getEvent, getFreeBusy, putEvent, EventGoneError } from "./calendar";
import { expandAndMergeBusy, isSlotFree, subtractInterval } from "./availability";
import {
  bookedNotice,
  cancelledNotice,
  fileOwnerNotice,
  movedNotice,
  type OwnerNotice,
} from "./email";
import { meetingLink, newRoomName } from "./jitsi";
import {
  bookingEvent,
  durationRange,
  findType,
  manageUrl,
  minutesBetween,
  nextSequence,
  rulesFor,
  validateDuration,
  validateWindow,
  withCurrentTimes,
} from "./booking";
import { signBookingToken, verifyBookingToken, type Booking } from "./token";
import type { MeetingType } from "./meeting-types";
import { resolve } from "path";

const config = loadConfig();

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
  const day = start.toISOString().slice(0, 10);
  const busy = await getFreeBusy(config, `${day}T00:00:00Z`, `${day}T23:59:59Z`);
  return isSlotFree(busy, config.schedule.bufferMinutes, start, end, ignore);
}

/** Call and manage links for a booking; the manage token carries the booking. */
function linksFor(booking: Booking) {
  const callLink =
    config.jitsi && booking.room
      ? meetingLink(config.jitsi, booking.room, new Date(booking.start), new Date(booking.end))
      : undefined;
  const link = config.manage
    ? manageUrl(config.manage, signBookingToken(config.manage.secret, booking))
    : undefined;
  return { callLink, manageUrl: link };
}

function fileNotice(notice: OwnerNotice): Promise<void> {
  return fileOwnerNotice(config, notice).catch((e) =>
    console.error("Owner notice failed:", e),
  );
}

function openToken(token: unknown): Booking | null {
  if (!config.manage || typeof token !== "string") return null;
  return verifyBookingToken(config.manage.secret, token);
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
    const links = linksFor(booking);
    await putEvent(config, booking.id, bookingEvent(config, booking, links), "create");

    await fileNotice(
      bookedNotice({
        guestName: name,
        guestEmail: email,
        start: booking.start,
        end: booking.end,
        notes: booking.notes,
        callLink: links.callLink,
      }),
    );

    return json({
      success: true,
      message: "Booking confirmed!",
      manageUrl: links.manageUrl ?? null,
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

  try {
    const state = await getEvent(config, link.id);
    if (state.status === "CANCELLED")
      return json({ success: true, message: "Booking cancelled." });

    const booking = withCurrentTimes(link, state);
    await putEvent(
      config,
      booking.id,
      bookingEvent(config, booking, {
        cancelled: true,
        sequence: nextSequence(state.sequence),
      }),
      "update",
    );

    await fileNotice(
      cancelledNotice({
        guestName: booking.name,
        guestEmail: booking.email,
        start: booking.start,
        end: booking.end,
      }),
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
    const links = linksFor(moved);
    await putEvent(
      config,
      moved.id,
      bookingEvent(config, moved, { ...links, sequence: nextSequence(state.sequence) }),
      "update",
    );

    await fileNotice(
      movedNotice({
        guestName: moved.name,
        guestEmail: moved.email,
        from: own,
        to: { start: moved.start, end: moved.end },
        callLink: links.callLink,
      }),
    );
    return json({
      success: true,
      message: "Booking moved!",
      start: moved.start,
      end: moved.end,
      manageUrl: links.manageUrl ?? null,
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
