// Mock backend for screenshots: serves public/ and answers /api/* with the
// real response shapes over fixed sample data. Not used in production.
//   bun design/scripts/mock-server.ts   (port 4174)
import { resolve } from "path";

const PUBLIC = resolve(import.meta.dir, "..", "..", "public");
const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { "Content-Type": "application/json" } });

const config = {
  ownerName: "Theo Ryzhenkov",
  timezone: "UTC",
  place: { city: "Tbilisi", timeZone: "Asia/Tbilisi", lat: 41.72, lon: 44.82 },
  workingDays: [1, 2, 3, 4, 5],
  workingHoursStart: "10:00",
  workingHoursEnd: "22:00",
  type: null,
  slotDurations: [15, 30, 45, 60],
  slotStepMinutes: 15,
  bufferMinutes: 15,
  minDuration: 15,
  maxDuration: 480,
  maxDaysAhead: 30,
};

// Buffer-expanded busy periods, as /api/busy returns them.
const BUSY: Record<string, [string, string][]> = {
  "2026-12-21": [["10:00", "11:15"], ["13:45", "15:15"], ["18:00", "19:00"]],
  "2026-12-22": [["10:00", "12:00"], ["14:30", "15:30"], ["19:45", "22:00"]],
  "2026-12-23": [["11:45", "13:15"], ["16:00", "17:45"]],
  "2026-12-24": [["10:00", "22:00"]],
  "2026-12-25": [["10:00", "22:00"]],
  "2026-12-28": [["12:00", "13:00"], ["17:30", "18:30"]],
  "2026-12-29": [["10:00", "10:45"], ["15:00", "16:30"]],
  "2026-12-30": [["13:00", "14:15"]],
  "2027-01-01": [["10:00", "22:00"]],
  "2027-01-05": [["10:00", "13:30"], ["17:00", "18:00"]],
  "2027-01-07": [["14:00", "16:00"]],
  "2027-01-12": [["10:00", "12:00"]],
};

const BOOKING = { name: "Maya Okafor", start: "2026-12-22T16:00:00Z", end: "2026-12-22T16:45:00Z", title: "Meeting" };

Bun.serve({
  port: 4174,
  hostname: "127.0.0.1",
  async fetch(req) {
    const url = new URL(req.url);
    const p = url.pathname;
    if (p === "/api/config") return json(config);
    if (p === "/api/busy") {
      const from = url.searchParams.get("from")!, to = url.searchParams.get("to")!;
      const out: { start: string; end: string }[] = [];
      for (const [d, spans] of Object.entries(BUSY))
        if (d >= from && d <= to) for (const [a, b] of spans) out.push({ start: `${d}T${a}:00.000Z`, end: `${d}T${b}:00.000Z` });
      // A guest moving their booking may pick its own time.
      const own = url.searchParams.get("t") ? out.filter((x) => !(x.start <= BOOKING.start && x.end >= BOOKING.end && x.start.startsWith("2026-12-22T14"))) : out;
      return json({ from, to, busyPeriods: own });
    }
    if (p === "/api/book" && req.method === "POST") {
      const b = await req.json();
      if (b.name === "Late") return json({ error: "This slot is no longer available. Please choose another time." }, 409);
      return json({ success: true, message: "Booking confirmed!", manageUrl: "/manage?t=demo" });
    }
    if (p === "/api/manage") {
      const t = url.searchParams.get("t");
      if (t === "gone") return json({ error: "This booking no longer exists." }, 410);
      if (t !== "demo" && t !== "cancelled") return json({ error: "This link is invalid or has expired." }, 403);
      return json({ booking: { ...BOOKING, cancelled: t === "cancelled" }, config });
    }
    if (p === "/api/cancel" && req.method === "POST") return json({ success: true, message: "Booking cancelled." });
    if (p === "/api/reschedule" && req.method === "POST") {
      const b = await req.json();
      const start = new Date(b.slot), end = new Date(start.getTime() + 45 * 60000);
      return json({ success: true, message: "Booking moved!", start: start.toISOString(), end: end.toISOString(), manageUrl: "/manage?t=demo" });
    }
    if (p.startsWith("/og/")) {
      const og = Bun.file(resolve(import.meta.dir, "..", "og", p.slice(4)));
      return (await og.exists()) ? new Response(og) : new Response("Not found", { status: 404 });
    }
    const file = Bun.file(resolve(PUBLIC, "." + (p === "/" || p === "/manage" ? "/index.html" : p)));
    return (await file.exists()) ? new Response(file) : new Response("Not found", { status: 404 });
  },
});
console.log("mock on http://127.0.0.1:4174");
