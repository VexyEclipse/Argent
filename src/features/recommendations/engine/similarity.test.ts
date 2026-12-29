import { describe, expect, it } from "vitest";
import { similarityIndex, type Features } from ".";

const title = (id: string, genres: string[], tags: string[] = [], studios: string[] = []): Features => ({ id, genres, tags, studios });

/** Enough of everything else that a shared rare feature stands out. */
const filler = Array.from({ length: 40 }, (_, i) => title(`f${i}`, ["Drama"], [`a${i % 9}`, `b${i % 7}`], [`s${i % 5}`]));

describe("likeness", () => {
  const library = [
    ...filler,
    title("loop", ["Science Fiction", "Drama"], ["time travel", "paradox", "scientist"]),
    title("again", ["Science Fiction"], ["time travel", "paradox"]),
    title("space", ["Science Fiction"], ["space", "alien"]),
    title("aliens", ["Science Fiction"], ["space", "alien"]),
    title("show", ["Sci-Fi & Fantasy"], ["robots"]),
    title("credits", ["Comedy"], ["aftercreditsstinger", "sequel"]),
    title("credits2", ["War"], ["aftercreditsstinger", "sequel"]),
  ];
  const index = similarityIndex(library);
  const near = (id: string) => index.near(library.find((t) => t.id === id)!);

  it("puts the closest first and never the title itself", () => {
    expect(near("loop")[0].id).toBe("again");
    expect(near("loop").map((n) => n.id)).not.toContain("loop");
    expect(near("space")[0].id).toBe("aliens");
  });

  it("still tells them apart when several are very close", () => {
    const close = similarityIndex([
      ...filler,
      title("a", ["War"], ["x", "y"]),
      title("b", ["War", "Western"], ["x", "y", "z"]),
      title("me", ["War", "Western"], ["x", "y", "z"]),
      title("c", ["Western"], ["z"]),
    ]).near(title("me", ["War", "Western"], ["x", "y", "z"]));
    expect(close.map((n) => n.id).slice(0, 2)).toEqual(["b", "a"]);
    expect(close[0].value).toBe(1);
    expect(close[1].value).toBe(1);
  });

  it("matches films with shows, whose genres have other names", () => {
    expect(near("loop").map((n) => n.id)).toContain("show");
  });

  it("isn't taken in by a shared common genre or production trivia", () => {
    expect(near("loop").map((n) => n.id)).not.toContain("f0");
    expect(near("credits")).toEqual([]);
  });

  it("is the same every time, and mutual", () => {
    expect(similarityIndex([...library]).near(library[40])).toEqual(near("loop"));
    const back = near("again").find((n) => n.id === "loop")!;
    expect(back.value).toBeCloseTo(near("loop").find((n) => n.id === "again")!.value);
  });

  it("copes with titles nothing is known about, and ones outside the library", () => {
    expect(index.near(title("bare", []))).toEqual([]);
    expect(index.near(title("elsewhere", ["Science Fiction"], ["time travel", "paradox"]))[0].id).toBe("again");
    expect(similarityIndex([]).near(library[0])).toEqual([]);
    // Added since: the one title it shares a tag with is found the way it will be later.
    const heists = [...filler, title("old", ["Drama"], ["heist"])];
    const added = title("new", ["Drama"], ["heist"]);
    expect(similarityIndex(heists).near(added)[0].id).toBe("old");
    expect(similarityIndex(heists).near(added)).toEqual(similarityIndex([...heists, added]).near(added));
  });
});
