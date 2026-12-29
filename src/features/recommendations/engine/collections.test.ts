import { describe, expect, it } from "vitest";
import { nextInSeries, type EngineItem, type Feedback, type ScoredItem } from ".";

const film = (id: string, over: Partial<EngineItem> & { seen?: boolean; at?: number; rating?: number; likes?: boolean } = {}): EngineItem => ({
  id,
  type: "Movie",
  name: id,
  genres: [],
  tags: [],
  studios: [],
  people: [],
  collection: "c",
  ...over,
  user: { played: Boolean(over.seen), playCount: 0, progress: over.at ?? 0, favorite: false, rating: over.rating, likes: over.likes },
});
const series = (seen: number[], over: Record<number, Parameters<typeof film>[1]> = {}) =>
  [1, 2, 3, 4].map((n) => film(`part ${n}`, { year: 2000 + n, seen: seen.includes(n), ...over[n] }));

/** What's left of them, best first; later parts score higher here, as they often do. */
function left(library: EngineItem[], dismissed: string[] = []) {
  const feedback: Feedback = { dismissed: Object.fromEntries(dismissed.map((id) => [id, 1])), impressions: {} };
  const scored = library
    .filter((i) => !i.user.played && !i.user.progress && !feedback.dismissed[i.id])
    .map((item, i): ScoredItem => {
      const reason = { kind: "explore" as const, text: "Something different" };
      return { item, score: i / 10, strength: "good", components: {} as ScoredItem["components"], reason, reasons: [reason] };
    });
  return nextInSeries(scored, library, feedback);
}
const ids = (list: ScoredItem[]) => list.map((s) => s.item.id);

describe("film series", () => {
  it("start with the first film, in the place its best one earned", () => {
    const out = left(series([]));
    expect(ids(out)).toEqual(["part 1"]);
    expect(out[0].score).toBeCloseTo(0.3);
    expect(out[0].reason.text).toBe("Something different");
  });

  it("go on with the one after the last you've seen, and say so", () => {
    const [next, ...rest] = left(series([1, 2]));
    expect(rest).toEqual([]);
    expect(next.item.id).toBe("part 3");
    expect(next.reason).toEqual({ kind: "series", text: "Next after part 2" });
    // The first ones may have been seen somewhere else.
    expect(ids(left(series([3])))).toEqual(["part 4"]);
  });

  it("offer one you missed once you've seen the last", () => {
    const out = left(series([1, 3, 4]));
    expect(ids(out)).toEqual(["part 2"]);
    expect(out[0].reason.text).toBe("Something different");
  });

  it("wait while you're part-way through one", () => {
    expect(left(series([1], { 2: { at: 0.4 } }))).toEqual([]);
    // Whether or not it's the next one.
    expect(left(series([], { 2: { at: 0.4 } }))).toEqual([]);
    expect(left(series([1], { 3: { at: 0.4 } }))).toEqual([]);
    // Looking back at an earlier one doesn't count.
    expect(ids(left(series([2], { 1: { at: 0.1 } })))).toEqual(["part 3"]);
  });

  it("stop at one you disliked, unless you went on and liked the next", () => {
    expect(left(series([1], { 1: { seen: true, rating: 2 } }))).toEqual([]);
    expect(left(series([1], { 1: { seen: true, likes: false } }))).toEqual([]);
    expect(ids(left(series([1], { 1: { seen: true, rating: 5 } })))).toEqual(["part 2"]);
    // Jellyfin makes a dislike of any score under 6.5.
    expect(ids(left(series([1], { 1: { seen: true, rating: 6, likes: false } })))).toEqual(["part 2"]);
    expect(ids(left(series([1, 2], { 1: { seen: true, rating: 2 } })))).toEqual(["part 3"]);
  });

  it("take two cuts of a film for one", () => {
    const cuts = (seen: string) => [
      film("first", { year: 2001, film: "1", seen: seen === "first" }),
      film("first, extended", { year: 2001, film: "1", seen: seen === "first, extended" }),
      film("second", { year: 2002, film: "2" }),
    ];
    for (const seen of ["first", "first, extended"]) {
      const out = left(cuts(seen));
      expect(ids(out)).toEqual(["second"]);
      expect(out[0].reason.text).toBe(`Next after ${seen}`);
    }
    expect(ids(left(cuts("")))).toEqual(["first"]);
    expect(left(cuts(""), ["first"])).toEqual([]);
  });

  it("take two cuts of a film for one when it has no series, too", () => {
    for (const collection of [undefined, "only this one in the library"]) {
      const cuts = (over: Parameters<typeof film>[1] = {}) => [
        film("cut", { collection, film: "1", ...over }),
        film("final cut", { collection, film: "1" }),
        film("other", { collection: undefined, film: "2" }),
      ];
      expect(ids(left(cuts()))).toEqual(["cut", "other"]);
      expect(ids(left(cuts({ seen: true })))).toEqual(["other"]);
      expect(ids(left(cuts({ at: 0.3 })))).toEqual(["other"]);
      expect(ids(left(cuts(), ["cut"]))).toEqual(["other"]);
      expect(ids(left(cuts(), ["final cut"]))).toEqual(["other"]);
    }
  });

  it("stop at a first film you turned down, and skip a later one", () => {
    expect(left(series([]), ["part 1"])).toEqual([]);
    const [skipped, ...rest] = left(series([1]), ["part 2"]);
    expect(rest).toEqual([]);
    expect(skipped.item.id).toBe("part 3");
    // Not "Next after part 1": it isn't.
    expect(skipped.reason.text).toBe("Something different");
  });

  it("go by release date before the year", () => {
    // Not by name, either.
    const library = [film("a", { year: 2001, released: Date.UTC(2001, 10) }), film("b", { year: 2001, released: Date.UTC(2001, 2) })];
    expect(ids(left(library))).toEqual(["b"]);
  });

  it("leave other films alone", () => {
    const library = [film("alone", { collection: undefined }), film("only one here", { collection: "d" })];
    expect(ids(left(library))).toEqual(["alone", "only one here"]);
  });
});
