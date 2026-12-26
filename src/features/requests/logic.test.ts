import { describe, expect, it } from "vitest";
import {
  canRequest,
  describeAsked,
  isSameUser,
  openSeasons,
  parseSearch,
  parseTitle,
  pickHit,
  seasonInTitle,
  seerrAddress,
  seerrPage,
  seerrProblem,
  type SearchHit,
} from "./logic";

const entry = (title: string, extra: Partial<Parameters<typeof pickHit>[0]> = {}) => ({
  title,
  titles: [title],
  year: 2024,
  format: "series" as const,
  ...extra,
});
const hit = (title: string, extra: Partial<SearchHit> = {}): SearchHit => ({ kind: "tv", id: 1, title, year: 2024, ...extra });

describe("parseTitle", () => {
  it("reads a film nobody asked for, and one on its way", () => {
    const film = parseTitle({ id: 7, title: "Some Film", releaseDate: "2024-03-01" }, "movie")!;
    expect(film).toMatchObject({ kind: "movie", id: 7, title: "Some Film", year: 2024, standing: "open" });
    expect(canRequest(film)).toBe(true);
    const asked = parseTitle({ id: 7, title: "Some Film", mediaInfo: { status: 2 } }, "movie")!;
    expect(asked.standing).toBe("pending");
    expect(canRequest(asked)).toBe(false);
  });

  it("knows which seasons are left to ask for", () => {
    const show = parseTitle(
      {
        id: 9,
        name: "Some Show",
        seasons: [0, 1, 2, 3, 4].map((n) => ({ seasonNumber: n, name: n ? `Season ${n}` : "Specials", episodeCount: 10 })),
        mediaInfo: {
          status: 4,
          seasons: [{ seasonNumber: 1, status: 5 }],
          requests: [
            { status: 1, seasons: [{ seasonNumber: 2 }] },
            { status: 3, seasons: [{ seasonNumber: 3 }] },
          ],
        },
      },
      "tv",
    )!;
    expect(show.seasons.map((s) => s.standing)).toEqual(["available", "pending", "open", "open"]);
    expect(openSeasons(show).map((s) => s.number)).toEqual([3, 4]);
    expect(canRequest(show)).toBe(true);
    expect(describeAsked(show)).toBe("Season 2 requested, waiting for approval");
  });

  it("says which seasons have been asked for", () => {
    const show = (...standing: ("open" | "pending" | "processing" | "available")[]) =>
      describeAsked({
        kind: "tv",
        id: 1,
        title: "Some Show",
        standing: "partial",
        seasons: standing.map((s, i) => ({ number: i + 1, name: `Season ${i + 1}`, episodes: 10, standing: s })),
      });
    expect(show("available", "open")).toBe("");
    expect(show("processing", "processing", "open")).toBe("Seasons 1 and 2 requested, on the way");
    expect(show("pending", "processing", "pending")).toBe("Seasons 1, 2, and 3 requested");
  });

  it("says no to anything else", () => {
    expect(parseTitle({ message: "Not found" }, "tv")).toBeNull();
    expect(parseTitle(null, "movie")).toBeNull();
    expect(canRequest(parseTitle({ id: 1, title: "x", mediaInfo: { status: 6 } }, "movie")!)).toBe(false);
  });
});

it("reads search results, without the people", () => {
  const json = {
    results: [
      { id: 1, mediaType: "person", name: "A Person" },
      { id: 2, mediaType: "tv", name: "Some Show", originalName: "Ein Titel", firstAirDate: "2020-01-01" },
    ],
  };
  expect(parseSearch(json)).toEqual([{ kind: "tv", id: 2, title: "Some Show", original: "Ein Titel", year: 2020 }]);
  expect(parseSearch({ error: "x" })).toEqual([]);
});

describe("pickHit", () => {
  it("takes the one with the name, of the right kind and year", () => {
    const hits = [
      hit("Some Show and More", { id: 1 }),
      hit("Some Show", { id: 2, kind: "movie" }),
      hit("Some Show", { id: 3, year: 1999 }),
      hit("Some Show", { id: 4 }),
    ];
    expect(pickHit(entry("Some Show"), hits)?.id).toBe(4);
  });

  it("doesn't guess", () => {
    expect(pickHit(entry("Some Show"), [hit("Another Show")])).toBeNull();
    expect(pickHit(entry("Some Show"), [hit("Some Show", { year: 1999 })])).toBeNull();
    expect(pickHit(entry("Some Show"), [])).toBeNull();
  });

  it("finds the series a later season belongs to", () => {
    expect(pickHit(entry("Some Show Season 3"), [hit("Some Show", { year: 2019 })])?.title).toBe("Some Show");
    expect(seasonInTitle("Some Show Season 3")).toBe(3);
    expect(seasonInTitle("Some Show 2nd Season")).toBe(2);
    expect(seasonInTitle("Some Show")).toBeUndefined();
  });

  it("knows it by its original name", () => {
    expect(pickHit(entry("Some Show", { titles: ["Some Show", "Aru Shou"] }), [hit("A Certain Show", { original: "Aru Shou" })])).not.toBeNull();
  });
});

it("tidies an address", () => {
  expect(seerrAddress("example.test:5055")).toBe("http://example.test:5055");
  expect(seerrAddress(" https://example.test/login/ ")).toBe("https://example.test");
  expect(seerrAddress("https://example.test/requests-app/")).toBe("https://example.test/requests-app");
  expect(seerrAddress("ftp://example.test")).toBeNull();
  expect(seerrAddress("http://me:secret@example.test")).toBeNull();
  expect(seerrAddress("")).toBeNull();
});

it("links to the title's own page, or to a search for it", () => {
  expect(seerrPage("http://example.test", { title: "Some Film", ids: { tmdb: "5" }, format: "movie" })).toBe("http://example.test/movie/5");
  expect(seerrPage("http://example.test", { title: "Some & Show", ids: { anilist: "5" }, format: "series" })).toBe(
    "http://example.test/search?query=Some%20%26%20Show",
  );
});

it("puts problems in words", () => {
  expect(seerrProblem(403, '{"message":"Movie Quota exceeded."}')).toMatch(/used up/);
  expect(seerrProblem(403, '{"message":"You do not have permission"}')).toBe("You do not have permission");
  expect(seerrProblem(403, "ForbiddenError: invalid csrf token")).toMatch(/CSRF/);
  expect(seerrProblem(409, "{}")).toMatch(/already/);
  expect(seerrProblem(500, "<html>")).toMatch(/500/);
  expect(seerrProblem(502, "<html>")).toMatch(/didn't answer/);
});

it("only takes a sign-in that is this user's", () => {
  const user = { Id: "abcd1234", Name: "Tester" };
  expect(isSameUser({ jellyfinUserId: "ABCD-1234" }, user)).toBe(true);
  expect(isSameUser({ jellyfinUserId: "ffff" }, user)).toBe(false);
  expect(isSameUser({ jellyfinUsername: "someone" }, user)).toBe(false);
  expect(isSameUser({}, user)).toBe(true);
});
