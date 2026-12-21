import { expect, test } from "bun:test";
import { light, sunAlt } from "./sun";
// @ts-expect-error: plain JS module shared with the browser
import * as page from "../public/sky.js";

test("the sun is up at noon in Tbilisi in December and down at midnight", () => {
  const noon = Date.UTC(2026, 11, 22, 8, 50); // ≈ solar noon at 44.8°E
  expect(sunAlt(noon, 41.72, 44.82)).toBeGreaterThan(20);
  expect(sunAlt(noon, 41.72, 44.82)).toBeLessThan(30); // winter: 90 − 41.7 − 23.4 ≈ 25°
  expect(sunAlt(Date.UTC(2026, 11, 22, 20), 41.72, 44.82)).toBeLessThan(-20);
});

test("light runs from twilight to full day", () => {
  expect(light(-20)).toBe(0);
  expect(light(-10)).toBe(0);
  expect(light(25)).toBe(1);
  expect(light(7.5)).toBe(0.5);
});

test("the email sun matches the booking page's", () => {
  for (const t of [Date.UTC(2026, 0, 1), Date.UTC(2026, 5, 21, 12), Date.UTC(2027, 2, 20, 6, 30)])
    for (const [lat, lon] of [[41.72, 44.82], [40.71, -74.01], [-33.87, 151.21], [64.15, -21.94]])
      expect(page.sunAlt(t, lat, lon)).toBe(sunAlt(t, lat, lon));
});
