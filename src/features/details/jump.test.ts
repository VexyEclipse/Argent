import { describe, expect, it } from "vitest";
import type { BaseItem } from "@/api/types";
import { findEpisodes } from "./jump";

const ep = (season: number, number: number, name = `Part ${number}`, extra: Partial<BaseItem> = {}): BaseItem =>
  ({ Id: `${season}-${number}`, Name: name, Type: "Episode", ParentIndexNumber: season, IndexNumber: number, ...extra }) as BaseItem;

const season = (n: number, count: number) => Array.from({ length: count }, (_, i) => ep(n, i + 1));
const show = [ep(0, 1, "Making the Harbour"), ...season(1, 12), ...season(2, 12), ...season(3, 12)];
const ids = (query: string, on?: number, list = show) => findEpisodes(list, query, on).map((m) => m.episode.Id);

describe("findEpisodes", () => {
  it("reads a season and an episode, however they're written", () => {
    for (const q of ["s2e5", "S02E05", "2x05", "season 2 episode 5", "s2 · e5", " S2 ep5 "]) expect(ids(q), q).toEqual(["2-5"]);
    expect(ids("s0e1")).toEqual(["0-1"]);
    expect(ids("s9e1")).toEqual([]);
  });

  it("goes to a season's first episode", () => {
    expect(ids("s3")).toEqual(["3-1"]);
    expect(ids("season 2")).toEqual(["2-1"]);
  });

  it("takes a bare number as the season on screen, then the show's count, then other seasons", () => {
    expect(ids("5", 2)).toEqual(["2-5", "1-5", "3-5"]);
    expect(ids("30", 1)).toEqual(["3-6"]);
    expect(findEpisodes(show, "30", 1)[0].overall).toBe(30);
    expect(ids("ep 30")).toEqual(["3-6"]);
    expect(ids("#30")).toEqual(["3-6"]);
    // Episode 5 of season 1 is also the show's fifth: said once, plainly.
    expect(findEpisodes(show, "5", 1)[0]).toEqual({ episode: show[5], overall: undefined });
    expect(ids("400")).toEqual([]);
  });

  it("counts a file with two episodes as two", () => {
    const list = [ep(1, 1, "Pilot", { IndexNumberEnd: 2 }), ep(1, 3), ep(2, 1), ep(2, 2)];
    expect(ids("2", 1, list)[0]).toBe("1-1");
    expect(ids("4", 1, list)).toEqual(["2-1"]);
  });

  it("leaves specials and clips out of the count, but finds them by name", () => {
    const list = [ep(0, 1, "Behind the Scenes"), ep(1, 1, "Arrival"), ep(1, 2, "Low Tide"), ep(1, 3, "The Arrow")];
    expect(ids("1", undefined, list)[0]).toBe("1-1");
    expect(ids("behind", 1, list)).toEqual(["0-1"]);
    expect(ids("arr", 1, list)).toEqual(["1-1", "1-3"]);
  });

  it("matches titles by every word, accents aside, and a number that's a title", () => {
    const list = [ep(1, 1, "Café Noir"), ep(1, 2, "The Last Night Ferry"), ep(1, 3, "Room 214")];
    expect(ids("cafe", 1, list)).toEqual(["1-1"]);
    expect(ids("ferry last", 1, list)).toEqual(["1-2"]);
    expect(ids("214", 1, list)).toEqual(["1-3"]);
    expect(ids("   ", 1, list)).toEqual([]);
  });

  it("offers a handful at most", () => {
    expect(ids("part").length).toBe(8);
  });
});
