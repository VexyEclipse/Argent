import { describe, expect, it } from "vitest";
import { undoSteps } from "./watched";

const never = { Id: "never", UserData: { Played: false, PlaybackPositionTicks: 0, PlayCount: 0 } };
const partWay = { Id: "part", UserData: { Played: false, PlaybackPositionTicks: 500, PlayCount: 1, LastPlayedDate: "2026-01-02" } };
const seen = { Id: "seen", UserData: { Played: true, PlaybackPositionTicks: 0, PlayCount: 3, LastPlayedDate: "2026-01-01" } };

describe("undoing a season marked watched or unwatched", () => {
  it("clears what was unwatched, puts resume points back and leaves the rest alone", () => {
    expect(undoSteps([never, partWay, seen], true)).toEqual([
      { id: "never", clear: true, data: undefined },
      { id: "part", clear: true, data: { Played: false, PlaybackPositionTicks: 500, PlayCount: 1, LastPlayedDate: "2026-01-02" } },
    ]);
  });

  it("puts back what was watched, with its count and date, after marking unwatched", () => {
    expect(undoSteps([never, partWay, seen], false)).toEqual([
      { id: "part", clear: false, data: { Played: false, PlaybackPositionTicks: 500, PlayCount: 1, LastPlayedDate: "2026-01-02" } },
      { id: "seen", clear: false, data: { Played: true, PlaybackPositionTicks: 0, PlayCount: 3, LastPlayedDate: "2026-01-01" } },
    ]);
  });

  it("copes with an item that has no watch state", () => {
    expect(undoSteps([{ Id: "x" }], true)).toEqual([{ id: "x", clear: true, data: undefined }]);
    expect(undoSteps([{ Id: "x" }], false)).toEqual([]);
  });
});
