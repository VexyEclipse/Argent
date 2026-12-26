import { expect, it } from "vitest";
import { asksForSearch } from "./useSearchShortcut";

const press = (key: string, held: Partial<Record<"ctrlKey" | "metaKey" | "altKey" | "shiftKey", boolean>> = {}) => ({
  key,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  ...held,
});

it("opens on / unless you're typing", () => {
  expect(asksForSearch(press("/"), false)).toBe(true);
  expect(asksForSearch(press("/"), true)).toBe(false);
  // Some keyboards need Shift for it.
  expect(asksForSearch(press("/", { shiftKey: true }), false)).toBe(true);
  expect(asksForSearch(press("k"), false)).toBe(false);
});

it("opens on Ctrl+K or Command+K, typing or not", () => {
  expect(asksForSearch(press("k", { ctrlKey: true }), true)).toBe(true);
  expect(asksForSearch(press("K", { metaKey: true }), false)).toBe(true);
  expect(asksForSearch(press("k", { ctrlKey: true, shiftKey: true }), false)).toBe(false);
  expect(asksForSearch(press("k", { ctrlKey: true, altKey: true }), false)).toBe(false);
  expect(asksForSearch(press("/", { ctrlKey: true }), false)).toBe(false);
});
