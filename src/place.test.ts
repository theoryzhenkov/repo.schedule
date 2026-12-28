import { describe, expect, test } from "bun:test";
import { cityOf, guestPlace, resolvePlace, type Zones } from "./place";
import { parseIso6709 } from "../scripts/gen-zones";
import zones from "../public/zones.json";

const Z = zones as unknown as Record<string, [number, number]>;

describe("owner place", () => {
  test("is off without OWNER_TIMEZONE", () => {
    expect(resolvePlace({}, Z)).toBeNull();
    expect(resolvePlace({ OWNER_TIMEZONE: " " }, Z)).toBeNull();
    // As written by an env file with empty values
    expect(resolvePlace({ OWNER_TIMEZONE: "", OWNER_LAT: "", OWNER_LON: "" }, Z)).toBeNull();
    expect(resolvePlace({ OWNER_TIMEZONE: "Asia/Tbilisi", OWNER_CITY: "", OWNER_LAT: "", OWNER_LON: "" }, Z)?.city).toBe("Tbilisi");
  });

  test("takes city and coordinates from the zone", () => {
    expect(resolvePlace({ OWNER_TIMEZONE: "Asia/Tbilisi" }, Z)).toEqual({
      city: "Tbilisi",
      timeZone: "Asia/Tbilisi",
      lat: 41.72,
      lon: 44.82,
    });
  });

  test("lets city and coordinates be overridden", () => {
    expect(
      resolvePlace(
        { OWNER_TIMEZONE: "Asia/Tbilisi", OWNER_CITY: "Batumi", OWNER_LAT: "41.64", OWNER_LON: "41.63" },
        Z,
      ),
    ).toEqual({ city: "Batumi", timeZone: "Asia/Tbilisi", lat: 41.64, lon: 41.63 });
  });

  test("rejects bad input", () => {
    expect(() => resolvePlace({ OWNER_TIMEZONE: "Mars/Olympus" }, Z)).toThrow("OWNER_TIMEZONE");
    expect(() => resolvePlace({ OWNER_TIMEZONE: "Asia/Tbilisi", OWNER_LAT: "41" }, Z)).toThrow("both");
    expect(() =>
      resolvePlace({ OWNER_TIMEZONE: "Asia/Tbilisi", OWNER_LAT: "91", OWNER_LON: "0" }, Z),
    ).toThrow("OWNER_LAT");
    expect(() => resolvePlace({ OWNER_TIMEZONE: "UTC" }, Z)).toThrow("coordinates");
  });

  test("names the city from the zone", () => {
    expect(cityOf("America/Argentina/Buenos_Aires")).toBe("Buenos Aires");
    expect(cityOf("UTC")).toBe("UTC");
  });
});

describe("zone table", () => {
  test("parses ISO 6709 coordinates", () => {
    expect(parseIso6709("+4143+04449")).toEqual([41.72, 44.82]);
    expect(parseIso6709("+404251-0740023")).toEqual([40.71, -74.01]);
  });

  test("covers old names browsers report", () => {
    expect(Z["Asia/Calcutta"]).toEqual(Z["Asia/Kolkata"]);
    expect(Z["Europe/Kiev"]).toEqual(Z["Europe/Kyiv"]);
  });
});

describe("guest place", () => {
  const zones: Zones = { "America/New_York": [40.71, -74.01] };
  test("comes from the browser's zone", () => {
    expect(guestPlace("America/New_York", zones)).toEqual({ city: "New York", timeZone: "America/New_York", lat: 40.71, lon: -74.01 });
    expect(guestPlace("Asia/Tokyo", zones)).toMatchObject({ city: "Tokyo", lon: 135 });
  });
  test("is unknown for anything else", () => {
    for (const bad of [undefined, 5, "", "UTC", "Etc/UTC", "Mars/Base", "<script>", "+04:00", "A/".repeat(80)]) expect(guestPlace(bad, zones)).toBeNull();
  });
});
