import { describe, expect, it } from "vitest";
import type { BaseItem } from "@/api/types";
import { around, following, mixed, playlistTarget, rowKeys } from "./logic";

const item = (Id: string, extra: Partial<BaseItem> = {}) => ({ Id, Name: Id, Type: "Movie", ...extra }) as BaseItem;
const watched = { UserData: { Played: true } } as Partial<BaseItem>;
const list = ["a", "b", "c", "d", "e"].map((id) => item(id));

describe("around", () => {
  it("follows the playlist's order and stops at its ends", () => {
    expect(around(list, ["b"]).prev?.Id).toBe("a");
    expect(around(list, ["b"]).next?.Id).toBe("c");
    expect(around(list, ["a"]).prev).toBeNull();
    expect(around(list, ["e"]).next).toBeNull();
    expect(around(list, ["gone"])).toEqual({ prev: null, next: null, at: -1 });
  });

  it("gets to the end of a playlist that has a title twice", () => {
    const twice = ["a", "b", "a", "c"].map((id) => item(id));
    const played = ["a"];
    let now = around(twice, ["a"], undefined, 0);
    while (now.next) {
      played.push(now.next.Id);
      now = around(twice, [now.next.Id], undefined, now.at + 1);
    }
    expect(played).toEqual(["a", "b", "a", "c"]);
    expect(following(twice, ["a"], undefined, 2)).toEqual(["c"]);
    expect(following(twice, ["a"])).toEqual(["b", "a", "c"]);
  });

  it("finds the title again when the playlist has changed since", () => {
    expect(around(list, ["d"], undefined, 1).at).toBe(3);
    expect(around(list, ["d"], undefined, 40).at).toBe(3);
  });

  it("knows a title by any of its ids (another copy may be playing)", () => {
    expect(around(list, ["copy-of-c", "c"]).next?.Id).toBe("d");
  });

  it("passes over what isn't there to play", () => {
    const gap = [item("a"), item("b", { LocationType: "Virtual" }), item("c")];
    expect(around(gap, ["a"]).next?.Id).toBe("c");
  });

  it("goes through every title once when shuffled, and back the same way", () => {
    const seed = 42;
    const order = mixed(list, seed).map((i) => i.Id);
    expect([...order].sort()).toEqual(["a", "b", "c", "d", "e"]);
    expect(mixed(list, seed).map((i) => i.Id)).toEqual(order);
    order.forEach((id, i) => {
      expect(around(list, [id], seed).next?.Id).toBe(order[i + 1]);
      expect(around(list, [id], seed).prev?.Id).toBe(order[i - 1]);
    });
    expect(
      new Set(
        [1, 2, 3, 4, 5, 6, 7, 8].map((s) =>
          mixed(list, s)
            .map((i) => i.Id)
            .join(),
        ),
      ).size,
    ).toBeGreaterThan(3);
  });
});

describe("playlistTarget", () => {
  it("starts at the top, or carries on where you are", () => {
    expect(playlistTarget(list)).toMatchObject({ item: { Id: "a" }, label: "Play" });
    expect(playlistTarget([item("a", watched), item("b")])).toMatchObject({ item: { Id: "b" }, label: "Continue" });
    const partWay = item("c", { UserData: { PlayedPercentage: 40 } } as Partial<BaseItem>);
    expect(playlistTarget([item("a"), item("b"), partWay])).toMatchObject({ item: { Id: "c" }, label: "Resume" });
    expect(playlistTarget([item("a", watched), item("b", watched)])).toMatchObject({ item: { Id: "a" }, label: "Play again" });
    expect(playlistTarget([])).toBeNull();
  });
});

it("tells apart a title that's in the list twice", () => {
  expect(rowKeys(["a", "b", "a", "a"])).toEqual(["a", "b", "a~1", "a~2"]);
});
