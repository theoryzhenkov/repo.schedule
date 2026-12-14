import { describe, expect, test } from "bun:test";
import { parseMeetingTypes } from "./meeting-types";

const globals = { workingHoursStart: "09:00", workingHoursEnd: "17:00" };
const parse = (raw: unknown, step = 15) =>
  parseMeetingTypes(typeof raw === "string" ? raw : JSON.stringify(raw), step, globals);

describe("parseMeetingTypes", () => {
  test("unset or blank means no types", () => {
    expect(parseMeetingTypes(undefined, 15, globals)).toEqual([]);
    expect(parseMeetingTypes("  ", 15, globals)).toEqual([]);
  });

  test("accepts full and minimal entries", () => {
    const types = parse([
      { slug: "intro", title: "Intro call", duration: 30 },
      {
        slug: "deep-dive-2",
        title: "Deep dive",
        duration: 60,
        description: "An hour.",
        workingDays: [2, 4],
        workingHoursStart: "13:00",
        workingHoursEnd: "16:00",
      },
    ]);
    expect(types).toEqual([
      { slug: "intro", title: "Intro call", duration: 30 },
      {
        slug: "deep-dive-2",
        title: "Deep dive",
        duration: 60,
        description: "An hour.",
        workingDays: [2, 4],
        workingHoursStart: "13:00",
        workingHoursEnd: "16:00",
      },
    ]);
  });

  test.each([
    ["not JSON", "{nope"],
    ["not an array", { slug: "a" }],
    ["entry not an object", ["intro"]],
    ["uppercase slug", [{ slug: "Intro", title: "T", duration: 30 }]],
    ["slug with slash", [{ slug: "a/b", title: "T", duration: 30 }]],
    ["empty slug", [{ slug: "", title: "T", duration: 30 }]],
    ["reserved api", [{ slug: "api", title: "T", duration: 30 }]],
    ["reserved manage", [{ slug: "manage", title: "T", duration: 30 }]],
    ["missing title", [{ slug: "a", duration: 30 }]],
    ["duration not a multiple of the step", [{ slug: "a", title: "T", duration: 20 }]],
    ["duration zero", [{ slug: "a", title: "T", duration: 0 }]],
    ["duration a string", [{ slug: "a", title: "T", duration: "30" }]],
    ["bad working day", [{ slug: "a", title: "T", duration: 30, workingDays: [7] }]],
    ["empty working days", [{ slug: "a", title: "T", duration: 30, workingDays: [] }]],
    ["bad hours", [{ slug: "a", title: "T", duration: 30, workingHoursStart: "9:00" }]],
    ["hours shorter than duration", [{ slug: "a", title: "T", duration: 60, workingHoursStart: "10:00", workingHoursEnd: "10:30" }]],
    ["hours not on the step", [{ slug: "a", title: "T", duration: 30, workingHoursStart: "09:00", workingHoursEnd: "12:10" }]],
    ["duplicate slug", [{ slug: "a", title: "T", duration: 30 }, { slug: "a", title: "U", duration: 15 }]],
  ])("rejects %s", (_name, raw) => {
    expect(() => parse(raw)).toThrow();
  });

  test("checks the inherited global hours too", () => {
    expect(() =>
      parseMeetingTypes(
        JSON.stringify([{ slug: "a", title: "T", duration: 30, workingHoursStart: "16:45" }]),
        15,
        globals,
      ),
    ).toThrow(/shorter/);
  });
});
