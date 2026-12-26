import { describe, expect, it } from "vitest";
import { eachFilmOnce, filmGroups, watchedOnce } from "./filmCopies";

const film = (id: string, tmdb: string | undefined, minutes: number, type: "Movie" | "Series" = "Movie") => ({
  id,
  type,
  minutes,
  ids: (tmdb ? { Tmdb: tmdb } : {}) as Record<string, string>,
});

describe("a film in the library twice", () => {
  const groups = filmGroups([film("a", "584", 107), film("b", "584", 108), film("c", "129", 125), film("d", undefined, 125), film("s", "584", 107, "Series")]);

  it("groups copies by their TheMovieDb id", () => {
    expect(groups.get("a")).toEqual(["a", "b"]);
    expect(groups.get("b")).toEqual(["a", "b"]);
    expect([groups.has("c"), groups.has("d"), groups.has("s")]).toEqual([false, false, false]);
  });

  it("leaves films of different lengths apart: a wrong match, or another cut", () => {
    expect(filmGroups([film("a", "1", 90), film("b", "1", 148)]).size).toBe(0);
  });

  it("shows each film once, wherever its copies are in the list", () => {
    const items = ["b", "c", "a", "d"].map((Id) => ({ Id }));
    expect(eachFilmOnce(items, groups).map((i) => i.Id)).toEqual(["b", "c", "d"]);
    expect(eachFilmOnce(items, new Map())).toBe(items);
  });

  it("counts what you've watched by the copy you play most", () => {
    const watched = [
      { Id: "a", UserData: { PlayCount: 1 } },
      { Id: "c", UserData: { PlayCount: 1 } },
      { Id: "b", UserData: { PlayCount: 3 } },
    ];
    expect(watchedOnce(watched, groups).map((i) => i.Id)).toEqual(["b", "c"]);
  });
});
