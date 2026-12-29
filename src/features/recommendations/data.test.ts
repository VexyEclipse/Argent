import { beforeEach, describe, expect, it, vi } from "vitest";
import { libraryQuery } from "./data";

const getItems = vi.hoisted(() => vi.fn());
vi.mock("@/api/jellyfin", () => ({ getItems, client: vi.fn() }));

beforeEach(() => {
  getItems.mockReset().mockResolvedValue({ Items: [], TotalRecordCount: 0 });
});

describe("what's asked of the server", () => {
  it("has what film series and likeness go by", async () => {
    await libraryQuery("me").queryFn();
    expect(getItems.mock.calls[0][0].fields).toEqual(expect.arrayContaining(["ProviderIds", "Genres", "Tags", "Studios"]));
  });
});
