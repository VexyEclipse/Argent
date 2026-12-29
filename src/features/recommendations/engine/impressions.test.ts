import { describe, expect, it } from "vitest";
import { fatigue, noteOpened, noteShown, type Impression } from ".";

/** Noon, where the tests run. */
const noon = (day: number) => new Date(2026, 5, day, 12).getTime();
const HOUR = 3_600_000;

/** Shown on each of these days. */
const shown = (...days: number[]) => days.reduce<Impression | undefined>((i, d) => noteShown(i, noon(d)), undefined)!;

describe("impressions", () => {
  it("count once a day, by the viewer's own days", () => {
    let i = noteShown(undefined, noon(1));
    i = noteShown(i, noon(1) + 11 * HOUR);
    expect(i.count).toBe(1);
    // Two hours later, past midnight.
    i = noteShown(i, noon(1) + 13 * HOUR);
    expect(i.count).toBe(2);
  });

  it("change nothing until the next day", () => {
    const before = shown(1, 2, 3, 4);
    const after = noteShown(before, noon(5));
    expect(fatigue(before, noon(5))).toBeGreaterThan(0);
    expect(fatigue(after, noon(5) + HOUR)).toBe(fatigue(before, noon(5)));
    expect(fatigue(after, noon(6))).toBeGreaterThan(fatigue(before, noon(5)));
  });

  it("leave a pick two days before it starts to make way", () => {
    expect(fatigue(shown(1), noon(2))).toBe(0);
    expect(fatigue(shown(1, 2), noon(3))).toBe(0);
    expect(fatigue(shown(1, 2, 3), noon(4))).toBeGreaterThan(0);
  });

  it("wear off when it's no longer shown", () => {
    const i = shown(1, 2, 3, 4, 5);
    expect(fatigue(i, noon(20))).toBeLessThan(fatigue(i, noon(7)) / 4);
  });

  it("stop for a few days after it's opened, not for good", () => {
    let i = noteOpened(shown(1, 2, 3, 4, 5), noon(5) + HOUR);
    // The day itself is as it was.
    expect(fatigue(i, noon(5) + 2 * HOUR)).toBe(fatigue(shown(1, 2, 3, 4), noon(5)));
    expect(fatigue(i, noon(6))).toBe(0);
    for (const d of [6, 7, 8]) i = noteShown(i, noon(d));
    expect(fatigue(i, noon(8) + HOUR)).toBe(0);
    expect(fatigue(i, noon(9))).toBeGreaterThan(0);
  });

  it("stay as they were when it's opened again on another day", () => {
    let i = noteOpened(shown(1, 2, 3, 4, 5, 6, 7), noon(7) + HOUR);
    i = noteShown(i, noon(8));
    expect(fatigue(i, noon(8))).toBe(0);
    i = noteOpened(noteOpened(i, noon(8) + HOUR), noon(8) + 2 * HOUR);
    expect(fatigue(i, noon(8) + 3 * HOUR)).toBe(0);
    // And the pause counts from the second time.
    expect(fatigue(i, noon(11))).toBe(0);
    expect(fatigue(i, noon(12))).toBeGreaterThan(0);
  });

  it("read what earlier versions stored", () => {
    const old: Impression = { count: 5, last: noon(1), clicked: true };
    expect(fatigue(old, noon(2))).toBe(0);
    expect(fatigue(old, noon(6))).toBeGreaterThan(0);
    const now = noteShown(old, noon(3));
    expect(now).toEqual({ count: 6, last: noon(3), before: { count: 5, last: noon(1) }, openedAt: noon(1) });
  });

  it("opening a title that was never shown isn't a showing", () => {
    expect(fatigue(noteOpened(undefined, noon(1)), noon(9))).toBe(0);
  });
});
