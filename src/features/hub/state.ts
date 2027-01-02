import { useCallback } from "react";
import { createSyncedMap } from "@/api/syncedMap";
import { useAuth } from "@/auth/AuthProvider";
import type { BaseItem } from "@/api/types";
import type { TrendEntry } from "@/features/trending/logic";

function map<T>(field: string, max = 500) {
  return createSyncedMap<T>({ prefsId: "argent-hub", field, storageKey: "argent.hub." + field, max });
}
export const options = map<boolean>("options");
export const links = map<string>("links");
export const additions = map<{ entry: TrendEntry; date?: string; at: number }>("toAdd");
export const plans = map<{ entry: TrendEntry; date?: string; state: string }>("plans");
export type ResponseKind = "Not interested" | "Snooze 30 days" | "Seen elsewhere" | "Wrong match" | "More like this";
export const reactions = map<{ kind: ResponseKind; at: number; title: string; poster?: string; genres: string[] }>("reactions");
export const reactKinds: ResponseKind[] = ["More like this", "Snooze 30 days", "Seen elsewhere", "Wrong match", "Not interested"];
export function muted(r?: { kind: ResponseKind; at: number }, now = Date.now()) {
  return !!r && r.kind !== "More like this" && (r.kind !== "Snooze 30 days" || now - r.at < 30 * 86400000);
}
export interface Part {
  key: string;
  title: string;
  id?: string;
  season?: number;
  year?: number;
  date?: string;
  type: string;
  optional?: boolean;
  entry?: TrendEntry;
  expected?: number;
}
export interface Family {
  name: string;
  parts: Part[];
}
export const families = map<Family>("families");
export const queue = map<{ name: string; at: number }>("queue", 100);
export function useQueue() {
  const list = queue.use();
  const id = useAuth().user?.Id ?? "";
  const ids = Object.keys(list).sort((a, b) => list[a].at - list[b].at);
  const first = () => ids.length ? list[ids[0]].at - 1 : Date.now();
  const add = (i: BaseItem, next = false) => queue.set(id, i.Id, {
    name: i.Type === "Episode" ? i.SeriesName + " · E" + i.IndexNumber : i.Name,
    at: next ? first() : Math.max(Date.now(), ids.length ? list[ids[ids.length - 1]].at + 1 : 0),
  });
  const remove = useCallback((key: string) => queue.remove(id, key), [id]);
  const move = (key: string) => queue.set(id, key, { ...list[key], at: first() });
  return { list, ids, add, move, remove };
}
export function useProtected(item?: BaseItem | null) {
  const hide = options.use().spoilers;
  return !!(hide && item?.Type === "Episode" && !item.UserData?.Played && !item.UserData?.PlaybackPositionTicks);
}
