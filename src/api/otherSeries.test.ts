import { describe, expect, it } from "vitest";
import { copyOnlySeasons, editionsOf, mergeDuplicateEpisodes } from "./duplicates";
import { describeFile, folderTitle, saidSeason } from "./fileNames";
import type { BaseItem } from "./types";
import { earlierUnwatched, partHeadings } from "@/features/details/episodes";
import { pickSeriesTarget, rowsAround } from "@/features/player/seriesTarget";

const ep = (path: string, s: number, n: number, minutes = 24, extra: Partial<BaseItem> = {}): BaseItem => ({
  Id: path,
  Name: path,
  Type: "Episode",
  ParentIndexNumber: s,
  IndexNumber: n,
  SeasonId: `season${s}`,
  MediaSources: [
    {
      Id: path,
      Path: `X:\\Shows\\${path}`,
      RunTimeTicks: minutes * 600_000_000,
      SupportsDirectPlay: true,
      SupportsDirectStream: true,
      SupportsTranscoding: true,
      MediaStreams: [],
    },
  ],
  ...extra,
});
const two = (n: number) => String(n).padStart(2, "0");
/** `count` files, numbered from 1, all in the season Jellyfin gave them. */
const run = (count: number, s: number, name: (n: string) => string, minutes = 24, extra: Partial<BaseItem> = {}) =>
  Array.from({ length: count }, (_, i) => ep(name(two(i + 1)), s, i + 1, minutes, extra));
/** As Jellyfin lists them: by number, whatever they are. */
const listed = (...runs: BaseItem[][]) => runs.flat().sort((a, b) => a.IndexNumber! - b.IndexNumber!);
const folders = (rows: BaseItem[]) => [...new Set(rows.map((e) => e.Id.split("\\").slice(-2, -1)[0]))];

describe("other seasons and shows numbered like a season's episodes", () => {
  it("shows a second season Jellyfin took for the first, after it, and plays on into it", () => {
    const first = run(13, 1, (n) => `Show\\2006 The Show\\Show - ${n} (BDrip) [Dual].mkv`);
    const second = run(12, 1, (n) => `Show\\[J] Show S2 - Two Rivers\\[J] Show S2 - ${n}.mkv`, 25);
    const third = run(12, 1, (n) => `Show\\[J] Show S3 - Finale\\[J] Show S3 - ${n}.mkv`, 25);
    const merged = mergeDuplicateEpisodes(listed(second, third, first));
    expect(merged).toHaveLength(37);
    expect(merged.some((e) => e.Copies)).toBe(false);
    expect(folders(merged)).toEqual(["2006 The Show", "[J] Show S2 - Two Rivers", "[J] Show S3 - Finale"]);
    expect(merged.slice(13, 25).map((e) => e.IndexNumber)).toEqual(second.map((e) => e.IndexNumber));
    expect([...partHeadings(merged).values()]).toEqual(["2006 The Show", "Show S2 - Two Rivers", "Show S3 - Finale"]);
    expect(partHeadings(merged.slice(0, 13)).size).toBe(0);
    const watched = merged.map((e, i) => (i < 13 ? { ...e, UserData: { Played: true } } : e));
    expect(pickSeriesTarget(watched, second[0])?.Id).toBe(second[0].Id);
    expect(pickSeriesTarget(merged, second[0])?.Id).toBe(first[0].Id);
  });

  it("keeps apart sister shows one release group names differently", () => {
    const moon = run(5, 1, (n) => `Moon\\Season 1\\s1-) Moon\\[d] Moon - ${n}.mkv`);
    const moonR = run(4, 1, (n) => `Moon\\Season 1\\s2-) Moon R\\[d] Moon R - ${n}.mkv`);
    const chronicles = run(3, 1, (n) => `Moon\\Moon Chronicles\\[d] Moon Chronicles - ${n}.mkv`);
    const merged = mergeDuplicateEpisodes(listed(moonR, chronicles, moon));
    expect(folders(merged)).toEqual(["s1-) Moon", "Moon Chronicles", "s2-) Moon R"]);
    expect([...partHeadings(merged).values()]).toEqual(["Moon", "Moon Chronicles", "Moon R"]);
  });

  it("lists files without a number after the episodes they're kept with", () => {
    const moon = run(3, 1, (n) => `Moon\\s1-) Moon\\[d] Moon - ${n}.mkv`);
    const moonR = run(2, 1, (n) => `Moon\\s2-) Moon R\\[d] Moon R - ${n}.mkv`);
    const next = run(2, 2, (n) => `Moon\\Season 2\\[d] Moon Crystal - ${n}.mkv`);
    // Jellyfin read neither a season nor a number from these: only the season they're filed under says where they go.
    const loose = (path: string) => ep(path, 1, 0, 24, { IndexNumber: undefined, ParentIndexNumber: undefined });
    const memorial = loose("Moon\\Memorial\\[d] Moon Memorial.mkv");
    const special = loose("Moon\\s2-) Moon R\\[d] Moon R Special.mkv");
    const merged = mergeDuplicateEpisodes([special, memorial, ...listed(moonR, moon), ...next]);
    expect(merged.map((e) => e.Id)).toEqual([...moon, memorial, ...moonR, special, ...next].map((e) => e.Id));
    expect(partHeadings(merged).get(moonR[0].Id)).toBe("Moon R");
    // Episodes lead to episodes; the rest play when picked, or once there's nothing else.
    expect(rowsAround(merged, merged[2]).after[0].Id).toBe(moonR[0].Id);
    expect(rowsAround(merged, merged[6 + 1]).before[0].Id).toBe(moonR[1].Id);
    expect(rowsAround(merged, merged[3]).after[0].Id).toBe(moonR[0].Id);
    expect(rowsAround(merged.slice(0, 4), merged[2]).after[0].Id).toBe(memorial.Id);
    expect(earlierUnwatched(merged, next[0].Id)).toHaveLength(5);
  });

  it("never hides a season's episodes behind an OVA's", () => {
    const ova = run(4, 2, (n) => `Black\\Season 2\\OVA\\Black - ${n}.mkv`, 24, { ImageTags: { Primary: "p" } });
    const season = run(12, 2, (n) => `Black\\Season 2\\Black - ${n}.mkv`);
    const merged = mergeDuplicateEpisodes(listed(ova, season));
    expect([...partHeadings(merged).values()]).toEqual(["OVA"]);
    expect(merged.slice(0, 12).map((e) => e.Id)).toEqual(season.map((e) => e.Id));
    expect(merged.slice(12).every((e) => e.OtherSeries)).toBe(true);
    // An OVA series in two releases, one of which says so, is one series.
    const plain = run(4, 1, (n) => `Black\\Blu-ray\\Black - ${n}.mkv`);
    expect(
      mergeDuplicateEpisodes(
        listed(
          run(4, 1, (n) => `Black\\OVA\\Black OVA - ${n}.mkv`),
          plain,
        ),
      ),
    ).toHaveLength(4);
  });

  it("still takes real copies for copies", () => {
    const named = run(6, 1, (n) => `Titan\\Season 1\\Attack on Titan - S01E${n}.mkv`);
    for (const other of [
      run(6, 1, (n) => `Titan\\Original\\[J] Shingeki no Kyojin - ${n} [1080p].mkv`),
      run(6, 1, (n) => `Titan\\Season 1\\[J] Attack on Titan S1 - ${n}v2.mkv`),
      run(6, 1, (n) => `Other\\Titan\\Attack on Titan - S01E${n}.mkv`),
      run(6, 1, (n) => `Titan\\Season 1\\[J] Attack on Titan 2020 - S01E${n}.mkv`),
    ]) {
      const merged = mergeDuplicateEpisodes(listed(named, other));
      expect(merged).toHaveLength(6);
      expect(merged.every((e) => e.Copies?.length === 1)).toBe(true);
    }
    // Unless you said a folder holds copies, whatever it's called.
    const second = run(6, 1, (n) => `Titan\\Titan S2\\[J] Titan S2 - ${n}.mkv`);
    const added = { added: { "x:/shows/titan/titan s2": 1 } };
    expect(mergeDuplicateEpisodes(listed(named, second), null, null, added)).toHaveLength(6);
  });

  it("shows a film or OVA kept in two libraries once, without calling its folder an edition", () => {
    const season = run(6, 1, (n) => `Anime\\Show\\Season 1\\[J] Show - ${n}.mkv`);
    const ova = (library: string) => run(2, 1, (n) => `${library}\\Show\\OVA\\[J] Show OVA - ${n}.mkv`, 24, { SeasonId: `ova-${library}` });
    const film = (library: string) => run(1, 1, (n) => `${library}\\Show\\Movies\\[J] Show Movie ${n}.mkv`, 95);
    const merged = mergeDuplicateEpisodes(listed(season, ova("Anime"), ova("Test"), film("Anime"), film("Test")));
    expect(merged).toHaveLength(9);
    expect(editionsOf(merged)).toEqual([]);
    expect([...copyOnlySeasons(merged)]).toEqual(["ova-Test"]);
  });
});

describe("what a file's path says", () => {
  it("reads the season out of folders and file names", () => {
    const cases: [string, number | null][] = [
      ["[J] Show S4 - F", 4],
      ["s2-) Harbour Lights R", 2],
      ["Season 03 - The Northern Journeys", 3],
      ["Show 2nd Season", 2],
      ["S3 Part 2", 3],
      ["Show (Season 1) S1-S4", null],
      ["Original", null],
    ];
    for (const [text, season] of cases) expect([text, saidSeason(text)]).toEqual([text, season]);
  });

  it("finds the name before the number, without its season", () => {
    expect(describeFile("X:/Show/Season 1/[J] Aki no Umi S1 - 01.mkv", 1)).toEqual({ group: "j", title: "akinoumi", season: 1, ova: false });
    expect(describeFile("X:/Show/[J] Aki no Umi - S06E01v2.mkv", 1)).toMatchObject({ title: "akinoumi", season: 6 });
    expect(describeFile("X:/Show/OVA/S01OAD03-A Trip, Part 1 [12345].mkv", 3)).toMatchObject({ title: null, season: null, ova: true });
  });

  it("names a folder for a heading", () => {
    expect(folderTitle("X:/Season 1/s2-) Harbour Lights R/a.mkv")).toBe("Harbour Lights R");
    expect(folderTitle("X:/Harbour/13 - Harbour Nights S1/a.mkv")).toBe("Harbour Nights S1");
    expect(folderTitle("X:/Show/[G] [BD]/a.mkv")).toBe("[G] [BD]");
  });
});
