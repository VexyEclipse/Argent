import { describe, expect, it } from "vitest";
import { copyIds, mergeDuplicateEpisodes, noteCopies, hasCopies, rowOf } from "./duplicates";
import { numberInTitle } from "./fileNames";
import { namedAsExtra } from "./sameEpisode";
import type { BaseItem } from "./types";

const MIN = 600_000_000;
const ep = (Id: string, s: number | undefined, e: number, path: string, minutes: number, extra: Partial<BaseItem> = {}): BaseItem => ({
  Id,
  Name: Id,
  Type: "Episode",
  ParentIndexNumber: s,
  IndexNumber: e,
  RunTimeTicks: minutes * MIN,
  MediaSources: [
    {
      Id,
      Path: `X:\\Shows\\${path}`,
      RunTimeTicks: minutes * MIN,
      SupportsDirectPlay: true,
      SupportsDirectStream: true,
      SupportsTranscoding: true,
      MediaStreams: [
        { Index: 0, Type: "Video", Width: 1920, Height: 1080 },
        { Index: 1, Type: "Audio" },
      ],
    },
  ],
  ...extra,
});
const season = (from: number, to: number, minutes = 24) =>
  Array.from({ length: to - from + 1 }, (_, i) => ep(`e${from + i}`, 1, from + i, `Show\\Season 1\\Show - ${String(from + i).padStart(2, "0")}.mkv`, minutes));
const brief = (list: BaseItem[]) => list.map((e) => e.Id);

describe("numbers Jellyfin misread", () => {
  const numbers = (list: BaseItem[]) => list.map((e) => [e.ParentIndexNumber, e.IndexNumber]);

  it("puts a long show's hundreds back together", () => {
    // "201" was read as season 2, episode 1, and 001–099 as specials.
    const split = (from: number, to: number) =>
      Array.from({ length: to - from + 1 }, (_, i) => from + i).map((n) =>
        ep(`n${n}`, Math.floor(n / 100), n % 100, `Duel\\Duel - ${String(n).padStart(3, "0")} - Title.mkv`, 24),
      );
    // One title held a number of its own.
    const odd = ep("n118", 100, 0, "Duel\\Duel - 118 - 9000 Steps vs 100.mkv", 24);
    const all = [...split(1, 117), odd, ...split(119, 224)];
    const merged = mergeDuplicateEpisodes(all);
    expect(numbers(merged)).toEqual(Array.from({ length: 224 }, (_, i) => [1, i + 1]));
    // One of Jellyfin's seasons on its own: the numbers, at least.
    expect(numbers(mergeDuplicateEpisodes(split(200, 224)))[3]).toEqual([2, 203]);
    // Seasons numbered 101, 201 are just that.
    const seasons = [...split(101, 113), ...split(201, 213)];
    expect(numbers(mergeDuplicateEpisodes(seasons))).toEqual(numbers(seasons));
  });

  it("doesn't take a title's \"Part 1\" for the episode's number", () => {
    const named = (n: number, title: string, read = n) => ep(`k${n}`, 1, read, `Kino\\Episode 0${n} - ${title}.mkv`, 24);
    const list = [
      named(1, "Pain"),
      named(6, "Arena Part 1", 1),
      named(2, "Others"),
      named(7, "Arena Part 2", 2),
      named(3, "Rain"),
      named(4, "Books"),
      named(5, "Adults"),
    ];
    expect(brief(mergeDuplicateEpisodes(list))).toEqual(["k1", "k2", "k3", "k4", "k5", "k6", "k7"]);
  });

  it("goes by the season's folder when the file names repeat the season before", () => {
    const files = (folder: number, code: number, from: number, to: number) =>
      Array.from({ length: to - from + 1 }, (_, i) => from + i).map((n) =>
        ep(`${folder}x${n}`, code, n, `Lion\\Season 0${folder}\\[J] Lion - S0${code}E${String(n).padStart(2, "0")}.mkv`, 24, { SeasonId: `season${folder}` }),
      );
    const merged = mergeDuplicateEpisodes([...files(1, 1, 1, 6), ...files(2, 1, 1, 4), ...files(2, 2, 5, 6)]);
    expect(numbers(merged)).toEqual([1, 2].flatMap((s) => [1, 2, 3, 4, 5, 6].map((n) => [s, n])));
    // One file misnamed, in a list of that season alone.
    const fourth = [...files(4, 1, 2, 2), ...files(4, 4, 1, 1), ...files(4, 4, 3, 6)];
    expect(brief(mergeDuplicateEpisodes(fourth))).toEqual(["4x1", "4x2", "4x3", "4x4", "4x5", "4x6"]);
    // A second half that goes on counting is right as it is, and so is a folder with another name for it.
    const halves = [...files(1, 1, 1, 6), ...files(2, 1, 7, 12)];
    expect(numbers(mergeDuplicateEpisodes(halves))).toEqual(numbers(halves));
    const third = [...files(3, 3, 5, 6), ...files(4, 3, 1, 6)];
    expect(mergeDuplicateEpisodes(third).every((e) => e.ParentIndexNumber === 3)).toBe(true);
  });
});

describe("files that only share an episode's number", () => {
  it("never shows a sample or a creditless ending in place of the episode, whichever comes first", () => {
    const sample = ep("sample", 1, 1, "Show\\_Video Sample\\Season 1 Pilot 8 minute Sample.mkv", 8, {
      ImageTags: { Primary: "p" },
      UserData: { PlaybackPositionTicks: 5, Played: true },
    });
    const ending = ep("ed2", 1, 2, "Show\\NC\\ED 02.mkv", 1.6, { ImageTags: { Primary: "p" } });
    for (const list of [
      [sample, ...season(1, 4), ending],
      [...season(1, 4), sample, ending],
    ]) {
      const merged = mergeDuplicateEpisodes(list);
      expect(brief(merged)).toEqual(["e1", "e2", "e3", "e4"]);
      expect(merged[0].Copies).toBeUndefined();
      expect(merged[0].Clips?.map((c) => c.Id)).toEqual(["sample"]);
      // Watching the clip isn't watching the episode.
      expect(merged[0].UserData?.Played).toBeFalsy();
      expect(copyIds(merged[1])).toEqual(["e2", "ed2"]);
      expect(rowOf(merged, "ed2")?.Id).toBe("e2");
      noteCopies("clips", merged, true);
      expect(hasCopies("clips")).toBe(true);
    }
  });

  it("takes a spot beside the episodes for a clip", () => {
    const spot = ep("spot", 1, 3, "Show\\Season 1\\Show - 15 Sec. Spot.mkv", 0.3);
    const merged = mergeDuplicateEpisodes([...season(1, 4), spot]);
    expect(brief(merged)).toEqual(["e1", "e2", "e3", "e4"]);
    expect(merged[2].Clips?.map((c) => c.Id)).toEqual(["spot"]);
  });

  it("gives films kept with the show rows of their own, after the season", () => {
    const films = [1, 2].map((n) => ep(`film${n}`, 1, n, `Show\\Movies\\Show Movie ${n}.mkv`, 75 + n * 10, { ImageTags: { Primary: "p" } }));
    const merged = mergeDuplicateEpisodes([films[0], ...season(1, 6, 22), films[1]]);
    expect(brief(merged)).toEqual(["e1", "e2", "e3", "e4", "e5", "e6", "film1", "film2"]);
    expect(merged.every((e) => !e.Copies && !e.Clips)).toBe(true);
    expect(merged[6].SeparateFile).toBe(true);
  });

  it("keeps a release's double-length finale as a copy", () => {
    const other = Array.from({ length: 5 }, (_, i) => ep(`b${i + 1}`, 1, i + 1, `Show\\Blu-ray\\Show - 0${i + 1}.mkv`, i === 4 ? 48 : 24));
    const merged = mergeDuplicateEpisodes([...season(1, 5), ...other]);
    expect(merged).toHaveLength(5);
    expect(merged[4].Copies).toHaveLength(1);
  });

  it("doesn't hide an episode whose name gives the wrong season behind a longer one", () => {
    // "Fourth" holds copies of season 4 from another library, and one file misnamed S01E02.
    const fourth = (library: string) => [1, 3, 4].map((n) => ep(`${library}4x${n}`, 4, n, `${library}\\Fourth\\Show - S04E0${n}.mkv`, 24));
    const misnamed = ep("misnamed", 1, 2, "a\\Fourth\\Show - S01E02.mkv", 24);
    const merged = mergeDuplicateEpisodes([...season(1, 4, 50), misnamed, ...fourth("a"), ...fourth("b")]);
    expect(merged.find((e) => e.Id === "misnamed")?.SeparateFile).toBe(true);
    expect(merged).toHaveLength(8);
  });

  it("keeps a spot shorter still than the others in its group a clip", () => {
    // Two adverts share a number no episode has: neither says how long an episode is.
    const adverts = [ep("spot1", 1, 30, "Show\\Season 1\\Extras\\Spot 30.mkv", 0.5), ep("spot2", 1, 30, "Show\\Season 1\\Extras\\Spot 30 (15).mkv", 0.25)];
    const merged = mergeDuplicateEpisodes([...season(1, 4), ...adverts]);
    expect(merged).toHaveLength(5);
  });

  it("keeps short episodes of another series apart rather than calling them clips", () => {
    const shorts = [7, 8, 12, 10].map((minutes, i) => ep(`web${i + 2}`, 1, i + 2, `Show\\Web series\\Show Web - 0${i + 2}.mkv`, minutes));
    const merged = mergeDuplicateEpisodes([...season(1, 10, 26), ...shorts]);
    expect(merged).toHaveLength(14);
    expect(merged.slice(10).every((e) => e.SeparateFile)).toBe(true);
  });

  it("leaves specials of different lengths alone, but not the ones named as extras", () => {
    const merged = mergeDuplicateEpisodes([
      ep("long", 0, 1, "Show\\Specials\\Show OVA 1.mkv", 24),
      ep("mini", 0, 1, "Show\\Specials\\Show Mini 1.mkv", 4),
      ep("op", 0, 1, "Show\\NC\\OP 01.mkv", 1.5),
    ]);
    expect(brief(merged)).toEqual(["long", "mini"]);
    expect(merged[0].Clips?.map((c) => c.Id)).toEqual(["op"]);
  });

  it("numbers episodes from their names when Jellyfin read one from a tag", () => {
    const list = [3, 1, 2].map((n) => ep(`g${n}`, 1, 80, `Show\\Season 1\\[Group] Show 0${n} [BD 1080 x265].mkv`, 24));
    const nced = ep("nced", 1, 80, "Show\\Season 1\\[Group] NCED 01 [BD 1080 x265].mkv", 1.5);
    const merged = mergeDuplicateEpisodes([nced, ...list]);
    expect(merged.map((e) => [e.Id, e.IndexNumber])).toEqual([
      ["g1", 1],
      ["g2", 2],
      ["g3", 3],
    ]);
    expect(merged[0].Clips?.map((c) => c.Id)).toEqual(["nced"]);
    // Two qualities of one episode, side by side, are still copies.
    const pair = [ep("hd", 1, 1, "Show\\Season 1\\Show - 01 [1080p].mkv", 24), ep("sd", 1, 1, "Show\\Season 1\\Show - 01 [480p].mkv", 24)];
    expect(mergeDuplicateEpisodes(pair)[0].Copies).toHaveLength(1);
  });

  it("goes by the full episodes where a season has a mini one beside each", () => {
    const minis = [1, 2, 3].map((n) => ep(`mini${n}`, 1, n, `Show\\Shorts\\Show Days - S01 E0${n}.mkv`, 1.5));
    const merged = mergeDuplicateEpisodes([...minis, ...season(1, 3)]);
    expect(brief(merged)).toEqual(["e1", "e2", "e3"]);
    expect(merged.some((e) => e.SeparateFile)).toBe(false);
    expect(merged[0].Clips?.map((c) => c.Id)).toEqual(["mini1"]);
    // A show that is all short episodes is one of those, not a set of clips.
    expect(mergeDuplicateEpisodes(minis)).toHaveLength(3);
  });

  it("numbers and orders episodes Jellyfin never numbered by their file names", () => {
    const loose = (Id: string, path: string, minutes = 25, s?: number) => ep(Id, s, 0, path, minutes, { IndexNumber: undefined });
    const merged = mergeDuplicateEpisodes([
      loose("film", "Show\\[G].Show.Distant.Shore.[BD.1080p].mkv", 92),
      loose("p17", "Show\\[G].Show.Episode.17.His.100.Reasons.1080p.Dual.Audio.mkv"),
      loose("p2", "Show\\[G].Show.Episode.02.Name.1080p.Dual.Audio.mkv"),
      loose("nced", "Show\\[G].Show.NCED.01.mkv", 1.5),
      loose("p1", "Show\\[G].Show.Episode.01.Name.1080p.Dual.Audio.mkv"),
    ]);
    expect(merged.map((e) => [e.Id, e.IndexNumber])).toEqual([
      ["film", undefined],
      ["p1", 1],
      ["p2", 2],
      ["nced", undefined],
      ["p17", 17],
    ]);
    expect(merged[1].NumberFromFile).toBe(true);
    // Never copies on the strength of a name, nor given a number the season has already.
    const twice = mergeDuplicateEpisodes([...season(1, 2), ...[2, 3].map((n) => loose(`x${n}`, `Show\\Other\\Show 0${n}.mkv`, 24, 1))]);
    expect(twice.map((e) => [e.Id, e.IndexNumber])).toEqual([
      ["e1", 1],
      ["e2", 2],
      ["x3", 3],
      ["x2", undefined],
    ]);
  });

  it("puts a half-numbered season, and seasons listed backwards, in order", () => {
    const [e1, e2, e3, e4] = [1, 2, 3, 4].map((n) => ep(`e${n}`, 1, n, `Show\\Season 1\\Show - S01E0${n}.mkv`, 24));
    const unread = (e: BaseItem) => ({ ...e, IndexNumber: undefined, ParentIndexNumber: undefined });
    const special = ep("sp", 0, 1, "Show\\Specials\\Show - S00E01.mkv", 24);
    expect(brief(mergeDuplicateEpisodes([special, unread(e4), unread(e3), e1, e2]))).toEqual(["sp", "e1", "e2", "e3", "e4"]);
    const second = [1, 2].map((n) => ep(`s2e${n}`, 2, n, `Show\\Season 2\\Show - S02E0${n}.mkv`, 24));
    expect(brief(mergeDuplicateEpisodes([...second, e1, e2]))).toEqual(["e1", "e2", "s2e1", "s2e2"]);
  });

  it("knows extras by name, and doesn't mistake episodes for them", () => {
    for (const path of [
      "Show/NC/OP 01v2.mkv",
      "Show/NC/ED 02.mkv",
      "Show/[G] Show NCED 01.mkv",
      "Show/_Video Sample/a.mkv",
      "Show/Extras/Interview.mkv",
      "Show/Show - Textless Opening.mkv",
    ])
      expect([path, namedAsExtra(path)]).toEqual([path, true]);
    for (const path of [
      "Show/Season 1/Show - 01.mkv",
      "Show/Season 1/Show S01E05 Edward.mkv",
      "Show/Season 1/Openly Honest.mkv",
      "Show/Season 1/Edge of Tomorrow - 02.mkv",
      undefined,
    ])
      expect([path, namedAsExtra(path)]).toEqual([path, false]);
    expect(numberInTitle("a/[Hakata Ramen] Golden Kamuy 05 [BD 1080 x265].mkv")).toBe(5);
    expect(numberInTitle("a/[Judas] Show - 12v2 (1080p).mkv")).toBe(12);
    expect(numberInTitle("a/Pilot.mkv")).toBeNull();
  });
});
