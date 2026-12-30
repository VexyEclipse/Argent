import { describe, expect, it } from "vitest";
import type { IndexEntry } from "@/api/libraryIndex";
import { franchiseGroups, hasStory, seasonStats, stories, walkingDead } from "./franchises";

const series = (name: string, year?: number): IndexEntry => ({ name, year, id: name, type: "Series", ids: {}, anime: false });
const film = (name: string, id: string): IndexEntry => ({ ...series(name), type: "Movie", ids: { TmdbCollection: id } });
describe("Franchise groups", () => {
  it("finds companion shows without assuming the original is present", () => {
    const items = [
      series("TWD: Daryl Dixon", 2023),
      series("Fear the Walking Dead", 2015),
      { ...series("Local title", 2020), original: "The Walking Dead: World Beyond" },
    ];
    const groups = franchiseGroups(items);
    const group = groups.get(items[0].id)!;
    expect(group.name).toBe(walkingDead);
    expect(group.items.map((i) => i.year)).toEqual([2015, 2020, 2023]);
    expect(stories.filter((s) => group.items.some((i) => hasStory(i, s.title))).map((s) => s.title)).toEqual([
      "Fear the Walking Dead",
      "The Walking Dead: World Beyond",
      "The Walking Dead: Daryl Dixon",
    ]);
  });
  it("keeps all seven scripted shows together without treating spin-offs as the original", () => {
    const items = stories.map((s) => series(s.title, s.year));
    const group = franchiseGroups(items).get(walkingDead)!;
    expect(group.items).toHaveLength(7);
    expect(group.items.filter((i) => hasStory(i, walkingDead))).toHaveLength(1);
    expect(hasStory(series("The Walking Dead (2010)"), walkingDead)).toBe(true);
  });
  it("groups Dragon Ball across collections and preserves independent film collections", () => {
    const items = [
      series("Dragon Ball"),
      series("Dragon Ball Z"),
      film("Dragon Ball Super: Super Hero", "123"),
      film("First film", "999"),
      film("A different title", "999"),
    ];
    const groups = franchiseGroups(items);
    expect(groups.get("Dragon Ball")?.items).toHaveLength(3);
    expect(groups.get("First film")?.items).toHaveLength(2);
  });
  it("matches complete title prefixes without grouping unrelated names", () => {
    const groups = franchiseGroups(
      ["GATE", "Steins;Gate", "Dragon Balloon", "The Walking Deadly", "Star Trek: Voyager", "Star Trek: Discovery"].map((n) => series(n)),
    );
    expect([...groups.keys()].sort()).toEqual(["Star Trek: Discovery", "Star Trek: Voyager"]);
  });
});
it("counts double episodes once, excludes virtual files and separates specials", () => {
  const result = seasonStats("db", [
    { Id: "1", IndexNumber: 1, IndexNumberEnd: 2, UserData: { Played: true } },
    { Id: "dup", IndexNumber: 2 },
    { Id: "3", IndexNumber: 3, LocationType: "Virtual" },
    { Id: "4", IndexNumber: 4 },
    { Id: "s", ParentIndexNumber: 0, IndexNumber: 1 },
  ]);
  expect(result?.perSeason).toEqual({ 0: 1, 1: 3 });
  expect(result?.inventory[1]).toEqual([1, 2, 4]);
  expect(result?.played[1]).toEqual([1, 2]);
  expect(result?.watched).toBe(2);
  expect(result?.playedBySeason[1]).toBe(2);
});
