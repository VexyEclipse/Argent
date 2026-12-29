import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BaseItem } from "@/api/types";
import { parseSmartQuery } from "./smart";
import { runSmartQuery } from "./smartSearch";

const getItems = vi.hoisted(() => vi.fn());
vi.mock("@/api/jellyfin", () => ({ getItems, client: vi.fn(), getPersons: vi.fn(), CARD_FIELDS: [] }));

describe("like another title", () => {
  const title = (Id: string, Type: "Movie" | "Series", Played: boolean, more: { begun?: boolean; IsFavorite?: boolean } = {}) => ({
    Id,
    Type,
    Played,
    ...more,
  });
  const server = [
    title("watched film", "Movie", true),
    title("new film", "Movie", false, { IsFavorite: true }),
    title("finished show", "Series", true, { IsFavorite: true }),
    title("begun show", "Series", false, { begun: true }),
    title("new show", "Series", false),
  ];
  beforeEach(() => {
    // As Jellyfin 10.11 answers: asked for shows alone, one with any episode watched counts as
    // watched; asked for shows and films together, no show does.
    getItems.mockReset().mockImplementation(async (q: { includeItemTypes: string[]; isPlayed?: boolean; isFavorite?: boolean }) => ({
      Items: server
        .filter((i) => q.includeItemTypes.includes(i.Type))
        .filter((i) => {
          if (q.isPlayed === undefined) return true;
          const played = i.Type === "Movie" ? i.Played : q.includeItemTypes.length === 1 && (i.Played || Boolean(i.begun));
          return played === q.isPlayed;
        })
        .filter((i) => !q.isFavorite || i.IsFavorite)
        .map((i) => ({ Id: i.Id, Type: i.Type, UserData: { Played: i.Played, IsFavorite: Boolean(i.IsFavorite) } })),
    }));
  });
  // The library as it was a while ago, with nothing watched yet.
  const library = server.map((i) => ({ Id: i.Id, Type: i.Type, UserData: { Played: false } })) as BaseItem[];
  const search = async (text: string) => {
    const similar = async (_id: string, _limit: number, keep: (i: BaseItem) => boolean) => library.filter(keep);
    const index = [{ id: "x", name: "Interstellar", type: "Movie", ids: {} }] as never;
    return (await runSmartQuery(parseSmartQuery(text)!, { index, animeIds: null, similar })).items.map((i) => i.Id);
  };

  it("applies the other words", async () => {
    expect(await search("films like Interstellar")).toEqual(["watched film", "new film"]);
    expect(await search("series like Interstellar")).toEqual(["finished show", "begun show", "new show"]);
    expect(getItems).not.toHaveBeenCalled();
  });

  it("goes by what you've watched since, and only by whole shows", async () => {
    expect(await search("watched films like Interstellar")).toEqual(["watched film"]);
    expect(await search("unwatched films like Interstellar")).toEqual(["new film"]);
    expect(await search("watched series like Interstellar")).toEqual(["finished show"]);
    expect(await search("unwatched series like Interstellar")).toEqual(["begun show", "new show"]);
  });

  it("goes by your favourites", async () => {
    expect(await search("favourite films like Interstellar")).toEqual(["new film"]);
    expect(await search("favourite series like Interstellar")).toEqual(["finished show"]);
  });
});

describe("large personal libraries", () => {
  it("finds a sole eligible item after the first page", async () => {
    const page = Array.from({ length: 300 }, (_, i) => ({ Id: String(i), Name: "show", Type: "Series" }));
    getItems
      .mockReset()
      .mockResolvedValueOnce({ Items: page, TotalRecordCount: 301 })
      .mockResolvedValueOnce({ Items: [{ Id: "301", Name: "Anime", Type: "Series", Tags: ["Isekai"] }], TotalRecordCount: 301 });
    const result = await runSmartQuery(parseSmartQuery("unstarted isekai anime"), { animeIds: new Set(["301"]), similar: async () => [] });
    expect(result.items.map((x) => x.Id)).toEqual(["301"]);
    expect(getItems.mock.calls[1][0].startIndex).toBe(300);
  });
  it("combines only the selected anime libraries", async () => {
    const index = ["a", "b", "c"].map((id) => ({ id, name: "Show " + id, type: "Series" as const, anime: true, animeLibraries: [id], ids: {} }));
    getItems.mockReset().mockResolvedValueOnce({ Items: index.map((i) => ({ Id: i.id, Type: i.type, Name: i.name })), TotalRecordCount: 3 });
    const { items } = await runSmartQuery(
      { ...parseSmartQuery("anime"), animeLibraries: ["a", "c"] },
      { index, animeIds: new Set(["a", "b", "c"]), similar: async () => [] },
    );
    expect(items.map((x) => x.Id)).toEqual(["a", "c"]);
  });
  it("distinguishes personal and community scores", async () => {
    getItems.mockReset().mockResolvedValueOnce({
      Items: [
        { Id: "a", Type: "Movie", CommunityRating: 10 },
        { Id: "b", Type: "Movie", CommunityRating: 8 },
      ],
      TotalRecordCount: 2,
    });
    const { items } = await runSmartQuery(parseSmartQuery("I rated 9+"), { scores: { b: { stars: 9 } }, animeIds: null, similar: async () => [] });
    expect(items.map((x) => x.Id)).toEqual(["b"]);
  });
});
