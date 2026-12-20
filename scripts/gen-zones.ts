// Generate public/zones.json: IANA zone -> [lat, lon] from tzdata's zone.tab
// (ISO 6709 coordinates of each zone's principal city).
//   bun scripts/gen-zones.ts /usr/share/zoneinfo/zone.tab
import { readFileSync, writeFileSync } from "fs";
import { resolve } from "path";

const src = process.argv[2] ?? "/usr/share/zoneinfo/zone.tab";

/** "+4143+04449" or "+404251-0740023" -> [lat, lon] in degrees. */
export function parseIso6709(s: string): [number, number] {
  const m = s.match(/^([+-])(\d{2})(\d{2})(\d{2})?([+-])(\d{3})(\d{2})(\d{2})?$/);
  if (!m) throw new Error(`bad ISO 6709 coordinate: ${s}`);
  const deg = (sign: string, d: string, mi: string, se?: string) =>
    (sign === "-" ? -1 : 1) * (+d + +mi / 60 + (se ? +se / 3600 : 0));
  const r2 = (n: number) => Math.round(n * 100) / 100;
  return [r2(deg(m[1], m[2], m[3], m[4])), r2(deg(m[5], m[6], m[7], m[8]))];
}

// Old names browsers still report (ICU canonical IDs).
const ALIASES: Record<string, string> = {
  "Asia/Calcutta": "Asia/Kolkata",
  "Asia/Katmandu": "Asia/Kathmandu",
  "Asia/Saigon": "Asia/Ho_Chi_Minh",
  "Asia/Rangoon": "Asia/Yangon",
  "Europe/Kiev": "Europe/Kyiv",
  "America/Buenos_Aires": "America/Argentina/Buenos_Aires",
  "America/Indianapolis": "America/Indiana/Indianapolis",
  "Atlantic/Faeroe": "Atlantic/Faroe",
  "Pacific/Ponape": "Pacific/Pohnpei",
  "Pacific/Truk": "Pacific/Chuuk",
};

if (import.meta.main) {
  const zones: Record<string, [number, number]> = {};
  for (const line of readFileSync(src, "utf8").split("\n")) {
    if (!line || line.startsWith("#")) continue;
    const [, coord, tz] = line.split("\t");
    zones[tz] = parseIso6709(coord);
  }
  for (const [old, now] of Object.entries(ALIASES)) if (zones[now]) zones[old] = zones[now];
  const sorted = Object.fromEntries(Object.entries(zones).sort(([a], [b]) => a.localeCompare(b)));
  const out = resolve(import.meta.dir, "..", "public", "zones.json");
  writeFileSync(out, JSON.stringify(sorted) + "\n");
  console.log(`${Object.keys(sorted).length} zones -> ${out}`);
}
