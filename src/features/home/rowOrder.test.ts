import { describe, expect, it } from "vitest";
import { moveTo } from "@/components/useReorder";
import { DEFAULT_ORDER, fullOrder, hiddenRows, isUsual, rearrange } from "./rowOrder";

describe("fullOrder", () => {
  it("is the usual order when nothing is saved, or what's saved isn't a list", () => {
    expect(fullOrder(undefined)).toEqual(DEFAULT_ORDER);
    expect(fullOrder("genres")).toEqual(DEFAULT_ORDER);
    expect(fullOrder([])).toEqual(DEFAULT_ORDER);
  });

  it("keeps the saved order and drops rows that no longer exist or repeat", () => {
    const saved = ["genres", "gone", "genres", ...DEFAULT_ORDER.filter((id) => id !== "genres")];
    const order = fullOrder(saved);
    expect(order[0]).toBe("genres");
    expect(order).toHaveLength(DEFAULT_ORDER.length);
  });

  it("puts a row that's new since it was saved after the one it usually follows", () => {
    const saved = ["movies", ...DEFAULT_ORDER.filter((id) => id !== "movies" && id !== "top-ten")];
    const order = fullOrder(saved);
    expect(order[order.indexOf("recent") + 1]).toBe("top-ten");
    expect(order[0]).toBe("movies");
  });

  it("puts a new row that usually comes first at the start", () => {
    expect(fullOrder(DEFAULT_ORDER.filter((id) => id !== "continue"))[0]).toBe("continue");
  });
});

describe("rearrange", () => {
  it("leaves rows that aren't listed where they are", () => {
    // "anime" isn't listed: this library has none.
    const listed = DEFAULT_ORDER.filter((id) => id !== "anime");
    const next = rearrange([...DEFAULT_ORDER], moveTo(listed, "genres", 0));
    expect(next[0]).toBe("genres");
    expect(next.indexOf("anime")).toBe(DEFAULT_ORDER.indexOf("anime"));
    expect(new Set(next).size).toBe(DEFAULT_ORDER.length);
  });
});

describe("moveTo", () => {
  it("moves one entry and stops at the ends", () => {
    expect(moveTo(["a", "b", "c"], "c", 0)).toEqual(["c", "a", "b"]);
    expect(moveTo(["a", "b", "c"], "a", 1)).toEqual(["b", "a", "c"]);
    expect(moveTo(["a", "b", "c"], "a", 9)).toEqual(["b", "c", "a"]);
    const same = ["a", "b"];
    expect(moveTo(same, "a", -1)).toBe(same);
    expect(moveTo(same, "x", 0)).toBe(same);
  });
});

it("knows when nothing has been changed", () => {
  expect(isUsual(fullOrder(undefined), hiddenRows(undefined))).toBe(true);
  expect(isUsual(fullOrder(undefined), hiddenRows(["genres"]))).toBe(false);
  expect(isUsual(moveTo([...DEFAULT_ORDER], "genres", 0), new Set())).toBe(false);
});
