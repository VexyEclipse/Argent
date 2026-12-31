import { afterEach, expect, it, vi } from "vitest";
import { cachedVault, persistVault, prepareVault } from "./storage";
import type { JellyfinClient } from "@/api/client";

afterEach(() => vi.unstubAllGlobals());

it("keeps the dirty snapshot even if both storage backends fail over an older copy", async () => {
  vi.stubGlobal("indexedDB", undefined);
  vi.stubGlobal("localStorage", {
    getItem: () => '{"entries":{},"removed":{}}',
    setItem() { throw new Error("quota"); },
  });
  const state = { entries: {}, removed: { show: Date.now() } };
  expect(cachedVault("quota").removed).toEqual({});
  await expect(persistVault("quota", state)).rejects.toThrow("quota");
  expect(cachedVault("quota")).toBe(state);
});

it("preserves the fallback copy when the previous database cannot be read", async () => {
  const account = { serverUrl: "https://offline", userId: "user" } as JellyfinClient;
  const key = "argent.vault.user@https%3A%2F%2Foffline";
  const old = { entries: {}, removed: { show: Date.now() } };
  const db = { open: vi.fn(() => { throw Error("blocked"); }) };
  const setItem = vi.fn();
  vi.stubGlobal("indexedDB", db);
  vi.stubGlobal("localStorage", { getItem: (id: string) => id === key ? JSON.stringify(old) : null, setItem });
  await prepareVault(account);
  expect(cachedVault(key)).toEqual(old);
  const updated = { entries: {}, removed: { ...old.removed, other: Date.now() } };
  await persistVault(key, updated);
  expect(setItem).toHaveBeenCalledWith(key, JSON.stringify(updated));
  expect(db.open).toHaveBeenCalledTimes(1);
});
