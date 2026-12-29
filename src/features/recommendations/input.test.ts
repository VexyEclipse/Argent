import { describe, expect, it } from "vitest";
import type { BaseItem, UserItemData } from "@/api/types";
import { toEngineItem } from "./data";
import { isEligible } from "./engine";
import { engineInput, startedIds } from "./input";

const MINUTE = 600_000_000;
const film = (Id: string, UserData: UserItemData = {}, over: Partial<BaseItem> = {}): BaseItem => ({
  Id,
  Name: Id,
  Type: "Movie",
  RunTimeTicks: 100 * MINUTE,
  UserData,
  ...over,
});
const show = (Id: string, UserData: UserItemData = {}): BaseItem => ({ Id, Name: Id, Type: "Series", UserData });
const seen = (item: BaseItem, plays = 1) => ({ item: toEngineItem(item), completion: 1, plays, lastPlayed: 1 });
const nothing = { signals: [], startedSeries: new Set<string>() };
const candidates = (input: ReturnType<typeof engineInput>) => input.library.filter((i) => isEligible(i, { dismissed: {}, impressions: {} })).map((i) => i.id);

describe("what the engine works from", () => {
  it("leaves out what you watched or started since the library was fetched", () => {
    // As the library still has them: none of it watched.
    const library = [film("finished"), film("half way"), film("new"), film("favourite"), show("started"), show("other")];
    const history = {
      signals: [
        seen(film("finished", { Played: true })),
        seen(film("half way", { PlaybackPositionTicks: 50 * MINUTE })),
        seen(film("favourite", { IsFavorite: true }), 0),
      ],
      startedSeries: new Set(["started"]),
    };
    expect(candidates(engineInput(library, history, {}))).toEqual(["new", "favourite", "other"]);
    expect([...startedIds(history)].sort()).toEqual(["finished", "half way", "started"]);
  });

  it("leaves out what the library knows about and the history doesn't", () => {
    const library = [film("finished", { Played: true }), film("new")];
    expect(candidates(engineInput(library, nothing, {}))).toEqual(["new"]);
  });

  it("counts a film kept twice as one", () => {
    const ids = { ProviderIds: { Tmdb: "1" } };
    const library = [film("hd", {}, ids), film("4k", {}, ids), film("extended", {}, { ...ids, RunTimeTicks: 150 * MINUTE }), film("new")];
    expect(candidates(engineInput(library, nothing, {}))).toEqual(["hd", "extended", "new"]);
    const history = { signals: [seen(film("4k", { Played: true }, ids))], startedSeries: new Set<string>() };
    expect(candidates(engineInput(library, history, {}))).toEqual(["extended", "new"]);
    // Marking a film marks every copy: in the history it's still one film.
    const both = {
      signals: [seen(film("hd", { Played: true }, ids)), seen(film("4k", { Played: true, IsFavorite: true }, ids), 3)],
      startedSeries: new Set<string>(),
    };
    const [one, ...more] = engineInput(library, both, { hd: { stars: 9, type: "Movie", ratedAt: 1 } }).history;
    expect(more).toEqual([]);
    expect(one).toMatchObject({ plays: 3, item: { user: { played: true, favorite: true, rating: 9 } } });
    // Played as one copy, scored as the other.
    expect(engineInput(library, history, { hd: { stars: 2, type: "Movie", ratedAt: 1 } }).history.map((s) => s.item.user.rating)).toEqual([2]);
    // Rated here, never played on the server.
    expect(candidates(engineInput(library, nothing, { "4k": { stars: 8, type: "Movie", ratedAt: 1 } }))).toEqual(["extended", "new"]);
  });

  it("puts your own scores over the server's, and learns from titles only rated here", () => {
    const library = [film("a", { Played: true }), film("b"), show("c")];
    const history = { signals: [seen(film("a", { Played: true, Rating: 3 }))], startedSeries: new Set<string>() };
    const input = engineInput(library, history, {
      a: { stars: 9, type: "Movie", ratedAt: 1 },
      b: { stars: 7, type: "Movie", ratedAt: 1 },
      c: { stars: 2, type: "Season", ratedAt: 1 },
    });
    expect(input.history.map((s) => [s.item.id, s.item.user.rating])).toEqual([
      ["a", 9],
      ["b", 7],
    ]);
    expect(candidates(input)).toEqual(["c"]);
  });

  it("gives up on a film by the day the rows are for, not in the middle of one", () => {
    const at = (day: number, hour: number) => new Date(2026, 5, day, hour).getTime();
    const left = (minutes: number, plays = 1) => {
      const item = toEngineItem(film("a", { PlaybackPositionTicks: minutes * MINUTE }));
      return { signals: [{ item, completion: item.user.progress, plays, lastPlayed: at(1, 21) }], startedSeries: new Set<string>() };
    };
    const abandoned = (day: number, hour: number, history = left(10)) => engineInput([film("a")], history, {}, at(day, hour)).history[0].abandoned;
    expect(abandoned(31, 8)).toBe(false);
    expect(abandoned(31, 23)).toBe(false);
    expect(abandoned(32, 1)).toBe(true);
    expect(abandoned(60, 1, left(30))).toBe(false);
    // Watched further, or lately, as the other copy.
    const ids = { ProviderIds: { Tmdb: "1" } };
    const [early, late] = [left(10).signals[0], { ...left(10).signals[0], item: toEngineItem(film("b", {}, ids)), lastPlayed: at(50, 21) }];
    const both = { signals: [early, late], startedSeries: new Set<string>() };
    expect(engineInput([film("a", {}, ids), film("b", {}, ids)], both, {}, at(60, 1)).history.map((s) => s.abandoned)).toEqual([false]);
  });

  it("reads a film's series and release date", () => {
    const e = toEngineItem(film("a", {}, { ProviderIds: { Tmdb: "1", TmdbCollection: "10" }, PremiereDate: "2001-05-01T00:00:00.0000000Z" }));
    expect(e.collection).toBe("10");
    expect(e.film).toBe("1");
    expect(e.released).toBe(Date.UTC(2001, 4, 1));
    expect(toEngineItem(film("b")).collection).toBeUndefined();
  });
});
