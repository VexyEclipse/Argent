import { describe, it, expect } from "vitest";
import type { BaseItem } from "@/api/types";
import { filmGroups } from "@/api/filmCopies";
import { findProblems } from "@/features/attention/problems";
import { pickMatch } from "@/features/ratings/transfer";
import { applyScan, emptyVault, statusOf, normalise, summariseEpisodes, type ScanTitle } from "@/features/vault/logic";
import { gaps } from "@/features/vault/inventory";
import { episodeGap } from "@/features/player/gap";
import { parseAniList } from "@/features/trending/logic";
import { matches, taste } from "./catalogue";
import { engineInput } from "@/features/recommendations/input";
import { toEngineItem } from "@/features/recommendations/data";

const series: ScanTitle = { type: "Series", id: "a", name: "Show", year: 2024, ids: { Tmdb: "123" }, rating: 9 };
const initial = applyScan(emptyVault(), [series], 10).state;
const anime = parseAniList({
  data: {
    Page: {
      media: [
        {
          id: 2,
          idMal: 77,
          title: { english: "Second" },
          genres: ["Fantasy"],
          relations: { edges: [{ relationType: "PREQUEL", node: { type: "ANIME", id: 1 } }] },
        },
      ],
    },
  },
})[0];
describe("identity", () => {
  it("prefers an exact MAL season to a prequel and tolerates manual corrections", () => {
    const pre = { id: "p", type: "Series" as const, name: "Prequel", anime: true, ids: { AniList: "1" } };
    const exact = { ...pre, id: "s", name: "Season 2", ids: { MAL: "77" } };
    expect(matches([pre, exact], {})(anime).id).toBe("s");
    expect(matches([pre], {})(anime)).toMatchObject({ uncertain: true, related: "p" });
    expect(matches([pre], { [anime.key]: "p" })(anime).id).toBe("p");
  });
  it("keeps a reimported score through the next two scans", () => {
    const back = { ...series, id: "b", rating: undefined };
    const first = applyScan(initial, [back], 20).state;
    const second = applyScan(normalise(JSON.parse(JSON.stringify(first))), [back], 30).state;
    expect(second.entries.a).toMatchObject({ previousIds: ["a"], rating: 9, id: "b" });
    expect(applyScan(second, [{ ...back, rating: 9, ratingRemoved: true }], 50).state.entries.a.rating).toBeUndefined();
  });
  it("never guesses between duplicate reimport candidates", () => {
    const old = applyScan(emptyVault(), [series, { ...series, id: "twin" }], 10).state;
    const updated = applyScan(old, [{ ...series, id: "back", rating: undefined }], 20).state;
    expect(updated.entries.back.rating).toBeUndefined();
    expect(updated.entries.back.previousIds).toBeUndefined();
  });
  it("does not transfer ratings between conflicting provider ids", () => {
    const scan = applyScan(initial, [{ ...series, id: "b", ids: { Tmdb: "456" }, rating: undefined }], 20);
    expect(scan.state.entries.b.rating).toBeUndefined();
    expect(scan.state.entries.a.missing).toBe(20);
  });
  it("matches distinct Japanese names and rejects ambiguous rows", () => {
    const row = { title: "夏目友人帳", year: 2008, stars: 9 };
    const a: BaseItem = { Name: "別名", Type: "Series", ProductionYear: 2008, Id: "a" };
    const b = { ...a, Id: "b", Name: row.title };
    expect(pickMatch(row, [a, b])).toBe(b);
    expect(pickMatch(row, [b, { ...b, Id: "c" }])).toBeNull();
  });
});
describe("inventory", () => {
  it("flags a season loss despite another season growing", () => {
    const first = applyScan(emptyVault(), [{ ...series, perSeason: { 1: 12, 2: 1 } }], 10);
    const second = applyScan(first.state, [{ ...series, perSeason: { 1: 11, 2: 2 } }], 20);
    expect(statusOf(second.state.entries.a)).toBe("incomplete");
  });
  it("retains a missing episode even if the total has not changed", () => {
    const first = applyScan(emptyVault(), [{ ...series, inventory: { 1: [1, 2, 3] }, perSeason: { 1: 3 } }], 10);
    const second = applyScan(first.state, [{ ...series, inventory: { 1: [1, 3, 4] }, perSeason: { 1: 3 } }], 20);
    const v = second.state.entries.a;
    expect(gaps(v.inventory, v.prior)).toMatchObject({ lost: ["S1 E02"], percent: 75 });
    expect(statusOf(v)).toBe("incomplete");
  });
  it("resolves ranges without inventing specials or missing premieres", () => {
    expect(gaps({ 0: [1, 6], 1: [401, 402, 403] }).possible).toEqual([]);
    const e = { Id: "ep", SeriesId: "s", IndexNumber: 1, IndexNumberEnd: 3, ParentIndexNumber: 1, Type: "Episode" as const, Name: "test" };
    expect(summariseEpisodes([e, e]).get("s")?.inventory).toEqual({ 1: [1, 2, 3] });
    expect(episodeGap(e, { ...e, IndexNumber: 5 })).toContain("E04");
    expect(episodeGap(e, { ...e, IndexNumber: 4 })).toBeUndefined();
  });
  it("finds the same copies even when a longer cut is first", () => {
    const films = [150, 100, 101].map((minutes) => ({ id: String(minutes), minutes, type: "Movie" as const, ids: { Tmdb: "7" } }));
    for (const order of [films, [...films].reverse()]) {
      expect(filmGroups(order).get("100")).toEqual(["100", "101"]);
      expect(
        findProblems(order.map((i) => ({ Name: i.id, Id: i.id, Type: i.type, RunTimeTicks: i.minutes * 600000000, ProviderIds: i.ids }))).twice[0].map(
          (i) => i.Id,
        ),
      ).toEqual(["100", "101"]);
    }
  });
});
it("uses season opinions without playing the series and removes audience tags", () => {
  const item: BaseItem = { Id: "s", Name: "show", Type: "Series", Genres: ["Fantasy"], Tags: ["argent-hidden-abcdef01", "Isekai"] };
  expect(toEngineItem(item).tags).toEqual(["Isekai"]);
  const result = engineInput([item], { signals: [], startedSeries: new Set() }, { part: { seriesId: "s", type: "Season", stars: 10, ratedAt: 1 } });
  expect(result.history[0].item.user.rating).toBe(10);
  expect(result.library[0].user.played).toBe(false);
  expect(taste([item], { s: { stars: 9 } }, {})(anime).why).toContain("Fantasy");
});
