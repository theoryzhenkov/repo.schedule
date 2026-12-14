import { loadConfig } from "./config";
import { getFreeBusy, createEvent } from "./calendar";
import { validateDate, expandAndMergeBusy } from "./availability";
import { fileOwnerNotice } from "./email";
import { meetingLink, newRoomName } from "./jitsi";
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

const server = Bun.serve({
  port: config.port,
  async fetch(req) {
    const url = new URL(req.url);

    // API routes
    if (url.pathname === "/api/config" && req.method === "GET") {
      const durations = config.schedule.slotDurations;
      return json({
        ownerName: config.schedule.ownerName,
        timezone: config.schedule.timezone,
        workingDays: config.schedule.workingDays,
        workingHoursStart: config.schedule.workingHoursStart,
        workingHoursEnd: config.schedule.workingHoursEnd,
        slotDurations: durations,
        slotStepMinutes: config.schedule.slotStepMinutes,
        bufferMinutes: config.schedule.bufferMinutes,
        minDuration: Math.min(...durations),
        maxDuration: Math.max(...durations),
        maxDaysAhead: config.schedule.maxDaysAhead,
      });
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
        const busy = await getFreeBusy(
          config,
          fromDate.toISOString(),
          toDateExcl.toISOString(),
        );
        const merged = expandAndMergeBusy(busy, config.schedule.bufferMinutes);
        return json({ from, to, busyPeriods: merged });
      } catch (e) {
        console.error("Busy error:", e);
        return error("Failed to fetch busy periods", 500);
      }
    }

    if (url.pathname === "/api/book" && req.method === "POST") {
      let body: {
        slot?: string;
        duration?: number;
        name?: string;
        email?: string;
        notes?: string;
      };
      const contentLength = parseInt(
        req.headers.get("content-length") || "0",
        10,
      );
      if (contentLength > 10_000) {
        return error("Request body too large", 413);
      }

      try {
        body = await req.json();
      } catch {
        return error("Invalid JSON body");
      }

      const slot = body.slot?.trim();
      const name = body.name?.trim().slice(0, 200);
      const email = body.email?.trim().slice(0, 200);
      const notes = body.notes?.trim().slice(0, 2000);
      const duration = body.duration;
      if (!slot || !name || !email || !duration) {
        return error("Missing required fields: slot, duration, name, email");
      }

      const minDuration = Math.min(...config.schedule.slotDurations);
      const maxDuration = Math.max(...config.schedule.slotDurations);
      if (
        duration < minDuration ||
        duration > maxDuration ||
        duration % config.schedule.slotStepMinutes !== 0
      ) {
        return error("Invalid duration");
      }

      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return error("Invalid email address");
      }

      // Parse slot time
      const slotDate = slot.slice(0, 10);
      const dateError = validateDate(config, slotDate);
      if (dateError) return error(dateError);

      const slotStart = new Date(slot);
      if (isNaN(slotStart.getTime())) return error("Invalid slot time");

      const slotEnd = new Date(slotStart.getTime() + duration * 60_000);

      // Re-check availability to prevent double-booking
      try {
        const timeMin = `${slotDate}T00:00:00Z`;
        const timeMax = `${slotDate}T23:59:59Z`;
        const busy = await getFreeBusy(config, timeMin, timeMax);
        const merged = expandAndMergeBusy(busy, config.schedule.bufferMinutes);
        const reqStart = slotStart.getTime();
        const reqEnd = slotEnd.getTime();
        const overlaps = merged.some(
          (b) =>
            reqStart < new Date(b.end).getTime() &&
            reqEnd > new Date(b.start).getTime(),
        );

        if (overlaps) {
          return error(
            "This slot is no longer available. Please choose another time.",
            409,
          );
        }

        const callLink = config.jitsi
          ? meetingLink(config.jitsi, newRoomName(), slotStart, slotEnd)
          : undefined;

        await createEvent(config, {
          summary: `Meeting: ${name} & ${config.schedule.ownerName}`,
          description: [
            `Booked by ${name} (${email})`,
            `Duration: ${duration} min`,
            notes ? `Notes: ${notes}` : "",
            callLink ? `\nJoin the call: ${callLink}` : "",
          ]
            .filter(Boolean)
            .join("\n"),
          location: callLink,
          startTime: slotStart.toISOString(),
          endTime: slotEnd.toISOString(),
          attendeeName: name,
          attendeeEmail: email,
        });

        const timeDisplay = `${slot.slice(11, 16)} – ${slotEnd.toISOString().slice(11, 16)}`;

        await fileOwnerNotice(config, {
          guestName: name,
          guestEmail: email,
          date: slotDate,
          timeDisplay,
          notes,
          callLink,
        }).catch((e) => console.error("Owner notice failed:", e));

        return json({
          success: true,
          message: "Booking confirmed!",
        });
      } catch (e) {
        console.error("Booking error:", e);
        return error("Failed to create booking", 500);
      }
    }

    // Static file serving
    const filePath = url.pathname === "/" ? "/index.html" : url.pathname;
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
