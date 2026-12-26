import { describe, expect, it } from "vitest";
import { genrePath, mergeGenres } from "./genres";

const list = (...names: string[]) => names.map((Name) => ({ Name, Id: Name.toLowerCase().replace(/\W+/g, "-") }));
const brief = (genres: ReturnType<typeof mergeGenres>) => genres.map((g) => [g.Name, ...g.Also]);

describe("one genre under several names", () => {
  it("shows Sci-Fi and Action once each, taking in the combined TV genres", () => {
    expect(
      brief(mergeGenres(list("Action", "Action & Adventure", "Adventure", "Comedy", "Fantasy", "Sci-Fi", "Sci-Fi & Fantasy", "Science Fiction")) as never),
    ).toEqual([
      ["Action", "action-adventure"],
      ["Adventure", "action-adventure"],
      ["Comedy"],
      ["Fantasy", "sci-fi-fantasy"],
      ["Science Fiction", "sci-fi", "sci-fi-fantasy"],
    ]);
  });

  it("keeps a combined genre when nothing it's made of is there", () => {
    expect(brief(mergeGenres(list("Action & Adventure", "Drama")) as never)).toEqual([["Action & Adventure"], ["Drama"]]);
    expect(genrePath({ Id: "a", Also: ["b", "c"] })).toBe("/genre/a?also=b,c");
    expect(genrePath({ Id: "a", Also: [] })).toBe("/genre/a");
  });
});
