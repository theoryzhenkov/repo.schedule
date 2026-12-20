// Build screenshot jobs for every page state of the real page against the
// mock server, plus a contact sheet. node design/scripts/states.cjs [filter]
const fs = require("fs");
const path = require("path");
const OUT = path.resolve(__dirname, "..", "build", "shots");
const B = "http://127.0.0.1:4174";
const sel = "window.__schedule.select('2026-12-22', 960, 45)";
const form = [{ eval: sel }, { wait: 150 }, { eval: "window.__schedule.viewForm()" }, { wait: 100 }];
const fill = [{ fill: ["#name", "Maya Okafor"] }, { fill: ["#email", "maya@okafor.studio"] }, { fill: ["#notes", "the Relay wakeup adapters"] }];
const STATES = [
  ["01-days", { url: `${B}/` }],
  ["02-days-loading", { url: `${B}/`, delay: "**/api/busy**" }],
  ["03-day-picked", { url: `${B}/`, actions: [{ eval: sel }] }],
  ["04-day-empty", { url: `${B}/`, actions: [{ eval: "window.__schedule.viewDay('2026-12-24')" }] }],
  ["05-day-error", { url: `${B}/`, routes: [{ match: "**/api/busy**", status: 500, body: { error: "Failed to fetch busy periods" } }], actions: [{ eval: "window.__schedule.viewDay('2026-12-23')" }] }],
  ["06-form", { url: `${B}/`, actions: [...form, ...fill] }],
  ["07-form-taken", { url: `${B}/`, actions: [...form, ...fill, { fill: ["#name", "Late"] }, { click: "#sub" }, { wait: 300 }] }],
  ["08-booked", { url: `${B}/`, actions: [...form, ...fill, { click: "#sub" }, { wait: 400 }] }],
  ["09-manage", { url: `${B}/manage?t=demo` }],
  ["10-cancel-confirm", { url: `${B}/manage?t=demo`, actions: [{ click: "#cancel" }] }],
  ["11-cancelled", { url: `${B}/manage?t=demo`, actions: [{ click: "#cancel" }, { click: "#yes" }, { wait: 400 }] }],
  ["12-moving", { url: `${B}/manage?t=demo`, actions: [{ click: "#move" }, { wait: 300 }, { eval: "window.__schedule.select('2026-12-22', 1080, 45)" }, { wait: 300 }] }],
  ["13-moved", { url: `${B}/manage?t=demo`, actions: [{ click: "#move" }, { wait: 300 }, { eval: "window.__schedule.select('2026-12-22', 1080, 45)" }, { wait: 300 }, { eval: "window.__schedule.viewForm()" }, { click: "#sub" }, { wait: 400 }] }],
  ["14-bad-link", { url: `${B}/manage?t=nope` }],
  ["15-tokyo-day", { url: `${B}/`, tz: "Asia/Tokyo", actions: [{ eval: sel }] }],
];
const filter = process.argv[2];
const jobs = [];
const rows = [];
for (const [name, st] of STATES) {
  if (filter && !name.includes(filter)) continue;
  rows.push(name);
  for (const theme of ["dark", "light"])
    for (const [vp, w, hgt, scale] of [["desktop", 1440, 900, 1], ["mobile", 390, 844, 2]])
      jobs.push({
        url: st.url, out: `${OUT}/${name}-${vp}-${theme}.png`, width: w, height: hgt, scale, scheme: theme, theme,
        clock: "2026-12-20T14:10:00Z", timezoneId: st.tz ?? "America/New_York",
        routes: st.routes, delay: st.delay, actions: st.actions, settle: 500,
      });
}
let h = `<!doctype html><html><head><style>body{margin:0;background:#0b0b0b;color:#bbb;font:14px system-ui;padding:24px}table{border-spacing:12px}td{vertical-align:top}img.d{width:520px;border:1px solid #333}img.m{width:140px;border:1px solid #333}th{text-align:left;font-weight:400;color:#888;white-space:nowrap}</style></head><body><table><tr><th></th><th>desktop dark</th><th>desktop light</th><th>mobile dark</th><th>mobile light</th></tr>`;
for (const r of rows) h += `<tr><th>${r}</th>${["desktop-dark", "desktop-light", "mobile-dark", "mobile-light"].map((k) => `<td><img class=${k[0]} src="shots/${r}-${k}.png"></td>`).join("")}</tr>`;
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, "..", "sheet.html"), h + "</table></body></html>");
fs.writeFileSync("/tmp/wren-shots/states.json", JSON.stringify(jobs));
console.log(jobs.length, "jobs");
