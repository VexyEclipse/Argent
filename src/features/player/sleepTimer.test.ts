import { describe, expect, it } from "vitest";
import { sleepIn, sleepLabel } from "./sleepTimer";

describe("sleepLabel", () => {
  const now = 1_000_000;
  it("says what's left, rounded up", () => {
    expect(sleepLabel(sleepIn(30, now), now)).toBe("30 min left");
    expect(sleepLabel(sleepIn(30, now), now + 61_000)).toBe("29 min left");
    expect(sleepLabel(sleepIn(1, now), now + 59_000)).toBe("1 min left");
  });
  it("covers off and the end of the episode", () => {
    expect(sleepLabel(null)).toBe("Off");
    expect(sleepLabel("end")).toBe("At the end");
  });
});
