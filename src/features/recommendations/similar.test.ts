import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BaseItem } from "@/api/types";
import { fetchSimilar } from "./similar";

const getItems = vi.hoisted(() => vi.fn());
vi.mock("@/api/jellyfin", () => ({ getItems, client: vi.fn(), CARD_FIELDS: [] }));

const title = (Id: string, Tags: string[], over: Partial<BaseItem> = {}): BaseItem => ({
  Id,
  Name: Id,
  Type: "Movie",
  Genres: ["Drama"],
  Tags,
  ...over,
});
const twice = { ProviderIds: { Tmdb: "1" }, RunTimeTicks: 1 };
let library: BaseItem[];
let fetches: number;
beforeEach(() => {
  library = [
    ...Array.from({ length: 30 }, (_, i) => title(`f${i}`, [`x${i % 7}`])),
    title("some", ["heist", "train"]),
    title("most", ["heist", "vault"]),
    title("show", ["heist", "vault"], { Type: "Series" }),
    title("target", ["heist", "vault"], twice),
    title("target 4k", ["heist", "vault"], twice),
    title("train", ["train"]),
  ];
  fetches = 0;
  getItems.mockReset().mockImplementation(async (q: { ids?: string[] }) => {
    if (!q.ids) fetches++;
    // In the library's order, as the server answers.
    const Items = q.ids ? library.filter((i) => q.ids!.includes(i.Id)) : [...library];
    return { Items, TotalRecordCount: Items.length };
  });
});
const names = (items: BaseItem[]) => items.map((i) => i.Id);

describe("more like this", () => {
  it("puts the closest first, its own kind before the other, and leaves out its other copy", async () => {
    expect(names(await fetchSimilar(new QueryClient(), "me", "target", 10))).toEqual(["most", "show", "some"]);
  });

  it("narrows down before it cuts the list off", async () => {
    expect(names(await fetchSimilar(new QueryClient(), "me", "target", 1, (i) => i.Type === "Series"))).toEqual(["show"]);
  });

  it("goes by the library already here, unless that's been marked out of date", async () => {
    const qc = new QueryClient();
    await fetchSimilar(qc, "me", "target", 10);
    await fetchSimilar(qc, "me", "target", 10);
    expect(fetches).toBe(1);
    // Matched to another film.
    library = library.map((i) => (i.Id === "most" ? title("most", ["x1"]) : i));
    await qc.invalidateQueries();
    expect(names(await fetchSimilar(qc, "me", "target", 10))).toEqual(["show", "some"]);
    expect(fetches).toBe(2);
  });
});
