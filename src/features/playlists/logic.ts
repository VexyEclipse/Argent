// Playing through a playlist. No DOM, no network.

import { progressOf } from "@/api/format";
import type { BaseItem } from "@/api/types";

export const playable = (items: BaseItem[]) => items.filter((i) => i.LocationType !== "Virtual");

/** A repeatable random number source (mulberry32), so "previous" finds what came before. */
function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The playlist shuffled: the same seed gives the same order. */
export function mixed<T>(items: T[], seed: number): T[] {
  const out = [...items];
  const random = seeded(seed);
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** The playlist as it plays: without what isn't there, in its order or a shuffled one. */
const inTurn = (items: BaseItem[], seed?: number) => (seed === undefined ? playable(items) : mixed(playable(items), seed));

/**
 * Where a title is in the playlist, given by any of its ids. `place` is where it was picked:
 * a title can be in a playlist twice, and going by its first place would play the same
 * stretch over and over. When the playlist has changed since, its first place it is.
 */
const placeOf = (list: BaseItem[], ids: string[], place?: number) =>
  place !== undefined && list[place] && ids.includes(list[place].Id) ? place : list.findIndex((i) => ids.includes(i.Id));

/** What comes before and after a title in the playlist, and where in it that is. */
export function around(items: BaseItem[], ids: string[], seed?: number, place?: number): { prev: BaseItem | null; next: BaseItem | null; at: number } {
  const list = inTurn(items, seed);
  const at = placeOf(list, ids, place);
  return at < 0 ? { prev: null, next: null, at } : { prev: list[at - 1] ?? null, next: list[at + 1] ?? null, at };
}

/** The ids of what follows a title in the playlist. */
export function following(items: BaseItem[], ids: string[], seed?: number, place?: number): string[] {
  const list = inTurn(items, seed);
  const at = placeOf(list, ids, place);
  return at < 0 ? [] : list.slice(at + 1).map((i) => i.Id);
}

/** Where Play starts: what was left part-way, else the first you haven't seen, else the top. */
export function playlistTarget(items: BaseItem[]): { item: BaseItem; at: number; label: string } | null {
  const list = playable(items);
  const found = (item: BaseItem, label: string) => ({ item, at: list.indexOf(item), label });
  const partWay = list.find((i) => progressOf(i) > 0 && progressOf(i) < 98 && !i.UserData?.Played);
  if (partWay) return found(partWay, "Resume");
  const next = list.find((i) => !i.UserData?.Played);
  if (next) return found(next, next === list[0] ? "Play" : "Continue");
  return list[0] ? found(list[0], "Play again") : null;
}

/** A key for each row: an entry's id, told apart when the same title is in the list twice. */
export function rowKeys(entries: string[]): string[] {
  const seen = new Map<string, number>();
  return entries.map((id) => {
    const n = seen.get(id) ?? 0;
    seen.set(id, n + 1);
    return n ? `${id}~${n}` : id;
  });
}
