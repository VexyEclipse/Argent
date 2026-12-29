import { it, expect } from "vitest";
import { snapshot, evaluate } from "./evaluation";
it("measures future favorites once per title without using ratings made before prediction", () => {
  const rank = snapshot(100, [{ id: "a" }, { id: "b" }, { id: "b" }, { id: "d", owned: true, missingPrerequisite: true }], ["a", "c"]);
  expect(rank).toMatchObject({ duplicates: 1, skippedPrequels: 1, owned: 1 });
  const movie = { name: "Movie", type: "Movie" as const, stars: 9, ratedAt: 99 };
  expect(evaluate(rank, { a: movie, b: { ...movie, ratedAt: 101 }, c: { ...movie, ratedAt: 105, stars: 8 } })).toEqual({ personal: 1, community: 0, total: 1 });
});
it("compares the first ten positions", () => {
  const keys = Array.from({ length: 15 }, (_, i) => String(i));
  const rank = snapshot(
    10,
    keys.map((id) => ({ id })),
    keys,
  );
  expect(rank.picks).toHaveLength(10);
  expect(rank.popular).toHaveLength(10);
  expect(rank.popular).not.toContain("10");
});
