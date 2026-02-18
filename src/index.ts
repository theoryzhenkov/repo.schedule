import { loadConfig } from "./config";
import { getFreeBusy, createEvent } from "./calendar";
import { computeSlots, validateDate } from "./availability";
import { sendConfirmations } from "./email";
import { join } from "path";

const config = loadConfig();

const PUBLIC_DIR = join(import.meta.dir, "..", "public");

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
      return json({
        ownerName: config.schedule.ownerName,
        timezone: config.schedule.timezone,
        workingDays: config.schedule.workingDays,
        workingHoursStart: config.schedule.workingHoursStart,
        workingHoursEnd: config.schedule.workingHoursEnd,
        slotDurationMinutes: config.schedule.slotDurationMinutes,
        maxDaysAhead: config.schedule.maxDaysAhead,
      });
    }

    if (url.pathname === "/api/slots" && req.method === "GET") {
      const dateStr = url.searchParams.get("date");
      if (!dateStr) return error("Missing date parameter");

      const dateError = validateDate(config, dateStr);
      if (dateError) return error(dateError);

      try {
        const timeMin = `${dateStr}T00:00:00Z`;
        const timeMax = `${dateStr}T23:59:59Z`;
        const busy = await getFreeBusy(config, timeMin, timeMax);
        const slots = computeSlots(config, dateStr, busy);
        return json({ date: dateStr, slots });
      } catch (e) {
        console.error("Slots error:", e);
        return error("Failed to fetch availability", 500);
      }
    }

    if (url.pathname === "/api/book" && req.method === "POST") {
      let body: {
        slot?: string;
        name?: string;
        email?: string;
        notes?: string;
      };
      try {
        body = await req.json();
      } catch {
        return error("Invalid JSON body");
      }

      const { slot, name, email, notes } = body;
      if (!slot || !name || !email) {
        return error("Missing required fields: slot, name, email");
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

      const slotEnd = new Date(
        slotStart.getTime() + config.schedule.slotDurationMinutes * 60_000,
      );

      // Re-check availability to prevent double-booking
      try {
        const timeMin = `${slotDate}T00:00:00Z`;
        const timeMax = `${slotDate}T23:59:59Z`;
        const busy = await getFreeBusy(config, timeMin, timeMax);
        const available = computeSlots(config, slotDate, busy);
        const stillFree = available.some((s) => s.start === slot);

        if (!stillFree) {
          return error(
            "This slot is no longer available. Please choose another time.",
            409,
          );
        }

        const event = await createEvent(config, {
          summary: `Meeting: ${name} & ${config.schedule.ownerName}`,
          description: [
            `Booked by ${name} (${email})`,
            notes ? `Notes: ${notes}` : "",
          ]
            .filter(Boolean)
            .join("\n"),
          startTime: slotStart.toISOString(),
          endTime: slotEnd.toISOString(),
          attendeeEmail: email,
        });

        const timeDisplay = `${slot.slice(11, 16)} – ${slotEnd.toISOString().slice(11, 16)}`;

        await sendConfirmations(config, {
          guestName: name,
          guestEmail: email,
          date: slotDate,
          timeDisplay,
          notes,
        }).catch((e) => console.error("Email send failed:", e));

        return json({
          success: true,
          message: "Booking confirmed!",
          eventLink: event.htmlLink,
        });
      } catch (e) {
        console.error("Booking error:", e);
        return error("Failed to create booking", 500);
      }
    }

    // Static file serving
    let filePath = url.pathname === "/" ? "/index.html" : url.pathname;
    const file = Bun.file(join(PUBLIC_DIR, filePath));
    if (await file.exists()) {
      return new Response(file);
    }

    return new Response("Not found", { status: 404 });
  },
});

console.log(`schedule.theor.net running on http://localhost:${server.port}`);
