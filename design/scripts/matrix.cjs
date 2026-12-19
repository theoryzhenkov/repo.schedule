// node design/scripts/matrix.cjs <dir> [<dir>...]  -> writes /tmp/wren-shots/matrix.json + contact sheets
// Then: node design/scripts/shoot.cjs /tmp/wren-shots/matrix.json
const fs = require("fs");
const path = require("path");
const ROOT = path.resolve(__dirname, "..", "prototypes");
const OUT = path.join(ROOT, "shots");
const BASE = "http://127.0.0.1:4173/design/prototypes";
const steps = ["date", "time", "form", "done"];
const jobs = [];
for (const d of process.argv.slice(2)) {
  for (const s of steps)
    for (const th of ["dark", "light"]) {
      const url = `${BASE}/${d}/?step=${s}&theme=${th}`;
      jobs.push({ url, out: `${OUT}/${d}/${s}-desktop-${th}.png`, width: 1440, height: 900, scheme: th, settle: 400 });
      jobs.push({ url, out: `${OUT}/${d}/${s}-mobile-${th}.png`, width: 390, height: 844, scheme: th, scale: 2, settle: 400 });
    }
  let h = `<!doctype html><html><head><style>body{margin:0;background:#0b0b0b;color:#bbb;font:14px system-ui;padding:24px}h1{font-size:18px;color:#eee;margin:0 0 16px}table{border-spacing:12px}td{vertical-align:top}img.d{width:560px;border:1px solid #333}img.m{width:152px;border:1px solid #333}th{text-align:left;font-weight:400;color:#888}</style></head><body><h1>${d}</h1><table><tr><th></th><th>desktop dark</th><th>desktop light</th><th>mobile dark</th><th>mobile light</th></tr>`;
  for (const s of steps)
    h += `<tr><th>${s}</th><td><img class=d src="${d}/${s}-desktop-dark.png"></td><td><img class=d src="${d}/${s}-desktop-light.png"></td><td><img class=m src="${d}/${s}-mobile-dark.png"></td><td><img class=m src="${d}/${s}-mobile-light.png"></td></tr>`;
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(`${OUT}/${d}-sheet.html`, h + "</table></body></html>");
  jobs.push({ url: `${BASE}/shots/${d}-sheet.html`, out: `${OUT}/${d}-sheet.png`, width: 1700, height: 900, fullPage: true, scheme: "dark", settle: 600 });
}
fs.writeFileSync("/tmp/wren-shots/matrix.json", JSON.stringify(jobs));
console.log(jobs.length, "jobs");
