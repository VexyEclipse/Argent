import { describe, expect, it } from "vitest";
import { TICKS_PER_MINUTE } from "@/api/format";
import type { BaseItem } from "@/api/types";
import { checkShow, describeShow, findProblems, lengthOf, shortPath } from "./problems";

const poster = { ImageTags: { Primary: "t" } };
const film = (Id: string, extra: Partial<BaseItem> = {}) =>
  ({ Id, Name: Id, Type: "Movie", Path: `/films/${Id}.mkv`, RunTimeTicks: 100 * TICKS_PER_MINUTE, ProviderIds: { Tmdb: Id }, ...poster, ...extra }) as BaseItem;
const ids = (list: BaseItem[]) => list.map((i) => i.Id);

describe("findProblems", () => {
  it("lists titles without a match, but for a collection's id", () => {
    const { unmatched } = findProblems([
      film("a"),
      film("b", { ProviderIds: {} }),
      film("c", { ProviderIds: { TmdbCollection: "9" } }),
      film("d", { ProviderIds: undefined }),
    ]);
    expect(ids(unmatched)).toEqual(["b", "c", "d"]);
  });

  it("lists titles without a poster", () => {
    expect(ids(findProblems([film("a"), film("b", { ImageTags: {} })]).noPoster)).toEqual(["b"]);
  });

  it("puts copies of a title together, and leaves other cuts and other kinds apart", () => {
    const same = { ProviderIds: { Tmdb: "7" } };
    const { twice } = findProblems([
      film("a", same),
      film("b", { ProviderIds: { tmdb: "7" } }),
      film("extended", { ...same, RunTimeTicks: 140 * TICKS_PER_MINUTE }),
      film("show", { ...same, Type: "Series" }),
      film("c"),
    ]);
    expect(twice.map(ids)).toEqual([["a", "b"]]);
  });

  it("takes a sample for a clip, not for an unmatched film", () => {
    const found = findProblems([film("sample", { Path: "/films/Some Film/Some Film sample.mkv", ProviderIds: {}, ImageTags: {} })]);
    expect(ids(found.clips)).toEqual(["sample"]);
    expect(found.unmatched).toEqual([]);
    expect(found.noPoster).toEqual([]);
  });

  it("says nothing about a tidy library", () => {
    expect(findProblems([film("a"), film("b")])).toEqual({ unmatched: [], noPoster: [], twice: [], clips: [] });
  });
});

describe("checkShow", () => {
  const show = { Id: "s", Name: "Some Show" };
  const ep = (Id: string, extra: Partial<BaseItem> = {}) =>
    ({ Id, Name: Id, Type: "Episode", SeriesId: "s", Path: `/tv/Some Show/${Id}.mkv`, ...extra }) as BaseItem;

  it("finds clips behind an episode, clips on their own, and copies", () => {
    const report = checkShow(show, [
      ep("e1", { Clips: [ep("e1 sample")] }),
      ep("e2", { Copies: [{ Id: "e2b", Path: "/tv/Some Show 4K/e2.mkv" }] }),
      ep("trailer", { Path: "/tv/Some Show/Trailers/one.mkv" }),
      ep("missing", { LocationType: "Virtual" }),
    ])!;
    expect(report.clips.map((c) => c.Id)).toEqual(["e1 sample", "trailer"]);
    expect(report.twice.map((g) => g.map((f) => f.Path))).toEqual([["/tv/Some Show/e2.mkv", "/tv/Some Show 4K/e2.mkv"]]);
    expect(describeShow(report)).toBe("2 clips counted as episodes, 1 episode more than once");
  });

  it("has nothing to say about a tidy show", () => {
    expect(checkShow(show, [ep("e1"), ep("e2")])).toBeNull();
  });
});

it("shortens paths and lengths", () => {
  expect(shortPath("D:\\Films\\Some Film\\film.mkv")).toBe("Some Film/film.mkv");
  expect(shortPath(undefined)).toBe("");
  expect(lengthOf(40 * 10_000_000)).toBe("40 sec");
  expect(lengthOf(24 * TICKS_PER_MINUTE)).toBe("24 min");
  expect(lengthOf(undefined)).toBe("");
});
