import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFeedback, recordImpressions, recordOpen } from "./feedback";

vi.mock("@/api/jellyfin", () => ({ client: vi.fn() }));

beforeEach(() => {
  const stored = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => stored.set(k, v) });
  vi.useFakeTimers();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
const on = (day: number, hour = 12) => vi.setSystemTime(new Date(2026, 5, day, hour));
const of = (id: string) => readFeedback("me").impressions[id];

describe("what was shown", () => {
  it("is kept per viewer, once a day", () => {
    on(1);
    recordImpressions("me", ["a", "b"]);
    on(1, 20);
    recordImpressions("me", ["a"]);
    on(2);
    recordImpressions("me", ["a"]);
    expect([of("a").count, of("b").count]).toEqual([2, 1]);
    expect(readFeedback("someone else").impressions).toEqual({});
  });

  it("remembers opening one without counting it as shown", () => {
    on(1);
    recordImpressions("me", ["a"]);
    on(3);
    recordOpen("me", "a");
    expect(of("a")).toMatchObject({ count: 1, last: new Date(2026, 5, 1, 12).getTime(), openedAt: Date.now() });
  });

  it("is forgotten after a month", () => {
    on(1);
    recordImpressions("me", ["a"]);
    on(35);
    recordImpressions("me", ["b"]);
    expect(of("a")).toBeUndefined();
  });
});
