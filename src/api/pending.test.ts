import { afterEach, beforeEach, it, expect, vi } from "vitest";
import { activateClient } from "./active";
import type { JellyfinClient } from "./client";
import { createSyncedMap } from "./syncedMap";
import { accountStorage, pending, retrySaves, finishSaves } from "./pending";
import { rate, relinkRatings, readRatings } from "@/features/ratings/store";

const clientFor = (userId: string, serverUrl = "one") => {
  const writes: string[] = [];
  let prefs: Record<string, string> = {};
  const request = vi.fn(async (path: string, opts: { method?: string; body?: { CustomPrefs?: Record<string, string> } }) => {
    if (opts.method === "POST") {
      writes.push(path);
      if (opts.body?.CustomPrefs) prefs = opts.body.CustomPrefs;
    }
    return { CustomPrefs: prefs };
  });
  const c = { userId, serverUrl, request } as unknown as JellyfinClient;
  return { c, request, writes, setPrefs: (p: Record<string, string>) => (prefs = p), read: () => prefs };
};
beforeEach(() => {
  vi.useFakeTimers();
  const data: Record<string, string> = {};
  vi.stubGlobal("window", globalThis);
  vi.stubGlobal(
    "localStorage",
    Object.assign(data, {
      getItem: (k: string) => data[k] ?? null,
      setItem: (k: string, v: string) => (data[k] = v),
      removeItem: (k: string) => delete data[k],
    }),
  );
});
afterEach(() => {
  activateClient(null);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
it("keeps separate save jobs across a fast profile change", async () => {
  const a = clientFor("one"),
    b = clientFor("two");
  const target = { type: "Movie" as const, id: "film", name: "Film" };
  activateClient(a.c);
  rate("one", target, { stars: 9, note: "first" });
  activateClient(b.c);
  rate("two", target, { stars: 6, note: "second" });
  await vi.advanceTimersByTimeAsync(1600);
  expect(JSON.stringify(b.read())).toContain("second");
  expect(JSON.stringify(b.read())).not.toContain("first");
  activateClient(a.c);
  retrySaves("one");
  await vi.advanceTimersByTimeAsync(5);
  expect(JSON.stringify(a.read())).toContain("first");
  expect(pending("one")).toHaveLength(0);
  expect(a.writes).toContain("/UserItems/film/UserData");
});
it("finishes a rapid rating before a switch", async () => {
  const a = clientFor("one");
  activateClient(a.c);
  rate("one", { type: "Movie", id: "film", name: "Film" }, { stars: 9, note: "first" });
  await finishSaves();
  expect(pending("one")).toHaveLength(0);
  expect(a.writes).toContain("/UserItems/film/UserData");
});
it("moves season notes only to a unique matching season number", () => {
  activateClient(clientFor("one").c);
  rate("one", { type: "Season", id: "old", seriesId: "s", seasonNumber: 2, name: "Season 2" }, { stars: 9, note: "liked it" });
  relinkRatings("one", "s", "new", [
    { Id: "a", IndexNumber: 2 },
    { Id: "b", IndexNumber: 2 },
  ]);
  expect(readRatings("one").ratings.old.stars).toBe(9);
  relinkRatings("one", "s", "new", [{ Id: "b", IndexNumber: 2 }]);
  expect(readRatings("one").ratings.b).toMatchObject({ seriesId: "new", note: "liked it" });
  expect(readRatings("one").ratings.old).toBeUndefined();
});
it("does not resurrect a reminder from a stale device", async () => {
  const a = clientFor("viewer");
  activateClient(a.c);
  const records = createSyncedMap<number>({ storageKey: "test", field: "entries", prefsId: "test" });
  records.set("viewer", "episode", 1);
  await vi.advanceTimersByTimeAsync(1600);
  const before = JSON.stringify(localStorage);
  records.remove("viewer", "episode");
  await vi.advanceTimersByTimeAsync(1600);
  Object.assign(localStorage, JSON.parse(before));
  records.set("viewer", "other", 2);
  await vi.advanceTimersByTimeAsync(1600);
  expect(JSON.parse(a.read().entries)).toEqual({ other: 2 });
});
it("retries a failed write and isolates identical ids on different servers", async () => {
  const a = clientFor("viewer");
  activateClient(a.c);
  const map = createSyncedMap<number>({ storageKey: "isolation", field: "prefs", prefsId: "isolation" });
  map.set("viewer", "show", 1);
  a.request.mockRejectedValueOnce(new Error("offline"));
  await vi.advanceTimersByTimeAsync(1600);
  expect(pending("viewer")).toHaveLength(1);
  retrySaves("viewer");
  await vi.advanceTimersByTimeAsync(10);
  expect(pending("viewer")).toHaveLength(0);
  expect(map.read("viewer").show).toBe(1);
  activateClient(clientFor("viewer", "different").c);
  expect(map.read("viewer").show).toBeUndefined();
  expect(accountStorage("isolation", "viewer")).toContain("different");
});
