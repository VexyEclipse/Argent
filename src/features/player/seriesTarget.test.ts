import { describe, expect, it } from "vitest";
import type { BaseItem } from "@/api/types";
import { pickSeriesTarget } from "./seriesTarget";

const ep = (Id: string, s?: number, e?: number, extra: Partial<BaseItem> = {}): BaseItem => ({
  Id,
  Name: Id,
  Type: "Episode",
  ParentIndexNumber: s,
  IndexNumber: e,
  ...extra,
});
const played = { UserData: { Played: true } };

describe("what Play starts for a show", () => {
  const webisode = ep("webisode", 0, 3);
  const loose = ep("[Judas] x265 10b");
  const regular = [ep("1x1", 1, 1), ep("1x2", 1, 2), ep("2x1", 2, 1)];

  it("starts a new show at its first numbered episode, not a special or a loose file", () => {
    expect(pickSeriesTarget([webisode, loose, ...regular], webisode)?.Id).toBe("1x1");
    expect(pickSeriesTarget([loose, ...regular], loose)?.Id).toBe("1x1");
    expect(pickSeriesTarget([ep("nc", 1, 0, { Path: "X:/Show/NC/OP 01.mkv" }), ...regular], undefined)?.Id).toBe("1x1");
  });

  it("doesn't let Next Up start a new show part-way", () => {
    expect(pickSeriesTarget(regular, regular[1])?.Id).toBe("1x1");
  });

  it("goes by the list where Jellyfin has no numbers of its own", () => {
    const list = [ep("film"), ...[1, 2, 3].map((n) => ep(`f${n}`, undefined, n, { NumberFromFile: true }))];
    expect(pickSeriesTarget(list, ep("f3"))?.Id).toBe("f1");
    const begun = list.map((e) => (e.Id === "f1" ? { ...e, ...played } : e));
    expect(pickSeriesTarget(begun, ep("f3"))?.Id).toBe("f2");
  });

  it("follows Next Up once you're watching, even to a special", () => {
    const begun = [{ ...regular[0], ...played }, regular[1], regular[2]];
    expect(pickSeriesTarget([webisode, ...begun], regular[1])?.Id).toBe("1x2");
    expect(pickSeriesTarget([webisode, ...begun], webisode)?.Id).toBe("webisode");
    // A loose file isn't what comes next: the episode after the last one watched is.
    expect(pickSeriesTarget([loose, ...begun], loose)?.Id).toBe("1x2");
  });

  it("plays the episode when Next Up is a clip or a copy behind it", () => {
    const row = ep("1x1", 1, 1, { Clips: [ep("sample", 1, 1)], Copies: [{ Id: "copy" }] });
    expect(pickSeriesTarget([row, regular[1]], ep("sample", 1, 1))?.Id).toBe("1x1");
    expect(pickSeriesTarget([row, regular[1]], ep("copy", 1, 1))?.Id).toBe("1x1");
  });

  it("starts a finished show over, and copes with shows that have only specials or nothing", () => {
    expect(pickSeriesTarget([webisode, ...regular.map((e) => ({ ...e, ...played }))], undefined)?.Id).toBe("1x1");
    expect(pickSeriesTarget([webisode], webisode)?.Id).toBe("webisode");
    expect(pickSeriesTarget([loose], undefined)?.Id).toBe(loose.Id);
    expect(pickSeriesTarget([], undefined)).toBeNull();
    expect(pickSeriesTarget([ep("v", 1, 1, { LocationType: "Virtual" })], undefined)).toBeNull();
  });
});
