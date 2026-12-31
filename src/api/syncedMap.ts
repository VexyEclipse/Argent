// A small per-user map kept in localStorage for speed and mirrored to one field of the
// user's Jellyfin DisplayPreferences, so it follows them to every device. Entries from
// other devices are merged in once per session; local entries win, unless entries say when
// they were made, in which case the newest does.

import { useEffect, useSyncExternalStore } from "react";
import { accountStorage, registerSave, queueSave } from "./pending";
import { useAuth } from "@/auth/AuthProvider";
import { client } from "./jellyfin";

const PREFS_CLIENT = "Argent";

interface DisplayPreferences {
  Id?: string;
  CustomPrefs?: Record<string, string | null>;
  [k: string]: unknown;
}

// Different fields in the same preference document often mount together.
// Staggered mounts share a short read window. Never reuse a snapshot across writes.
const reads = new WeakMap<ReturnType<typeof client>, Map<string, Promise<DisplayPreferences>>>();
function readDocument(c: ReturnType<typeof client>, path: string, query: { userId: string; client: string }, push: boolean) {
  const map = reads.get(c) ?? new Map<string, Promise<DisplayPreferences>>();
  reads.set(c, map);
  const key = path + "/" + query.userId;
  if (push) {
    map.delete(key);
    return c.request<DisplayPreferences>(path, { query });
  }
  const pending = map.get(key);
  if (pending) return pending;
  const result = c.request<DisplayPreferences>(path, { query });
  const expire = () => { if (map.get(key) === result) map.delete(key); };
  result.then(() => setTimeout(expire, 1500), expire);
  map.set(key, result);
  return result;
}
export interface SyncedMap<T> {
  read(userId: string): Record<string, T>;
  set(userId: string, key: string, value: T): void;
  remove(userId: string, key: string): void;
  /** The signed-in user's map, re-rendering when it changes. */
  use(enabled?: boolean): Record<string, T>;
}

export function createSyncedMap<T>(opts: {
  prefsId: string;
  field: string;
  storageKey: string;
  max?: number;
  /** When a value was set. For a map whose keys stay the same, so another device's newer change is taken. */
  stamp?: (value: T) => number;
}): SyncedMap<T> {
  const key = (userId: string) => accountStorage(opts.storageKey, userId);
  const path = `/DisplayPreferences/${opts.prefsId}`;
  const listeners = new Set<() => void>();
  const subscribe = (fn: () => void) => {
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  };
  const emit = () => listeners.forEach((fn) => fn());
  // useSyncExternalStore needs the same object back until something changes.
  let cache: { userId: string; raw: string | null; value: Record<string, T> } = { userId: "", raw: null, value: {} };

  const pulled = new Set<string>();

  function read(userId: string): Record<string, T> {
    let raw: string | null = null;
    try {
      raw = localStorage.getItem(key(userId));
    } catch {
      /* ignore */
    }
    if (userId === cache.userId && raw === cache.raw) return cache.value;
    let value: Record<string, T> = {};
    try {
      const parsed = JSON.parse(raw || "{}");
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) value = parsed;
    } catch {
      /* ignore */
    }
    cache = { userId, raw, value };
    return value;
  }

  const meta = opts.field + ".revisions";
  const name = opts.prefsId + "/" + opts.field;
  type Clock = Record<string, number>;
  function clock(id: string): Clock {
    try {
      return JSON.parse(localStorage.getItem(key(id) + ".clock") || "{}") || {};
    } catch {
      return {};
    }
  }
  function save(id: string, value: Record<string, T>, times: Clock) {
    const keys = Object.keys(value);
    if (opts.max) {
      keys.sort((a, b) => Math.abs(times[a] || 0) - Math.abs(times[b] || 0));
      for (const k of keys.slice(0, Math.max(0, keys.length - opts.max))) {
        delete value[k];
        times[k] = -Date.now();
      }
    }
    try {
      localStorage.setItem(key(id), JSON.stringify(value));
      localStorage.setItem(key(id) + ".clock", JSON.stringify(times));
    } catch {
      return;
    }
    emit();
  }
  function edit(id: string, k: string, value?: T) {
    const next = { ...read(id) };
    const times = clock(id);
    const stamp = Math.max(Date.now(), Math.abs(times[k] || 0) + 1);
    if (value === undefined) {
      delete next[k];
      times[k] = -stamp;
    } else {
      next[k] = value;
      times[k] = stamp;
    }
    save(id, next, times);
    queueSave(name, id);
  }
  async function reconcile(id: string, c: ReturnType<typeof client>, push: boolean) {
    const query = { userId: id, client: PREFS_CLIENT };
    const current = await readDocument(c, path, query, push);
    if (c !== client()) throw new Error("Profile changed");
    const prefs = current?.CustomPrefs ?? {};
    const remote: Record<string, T> = JSON.parse(prefs[opts.field] || "{}");
    const stamps: Clock = JSON.parse(prefs[meta] || "{}");
    const next = { ...read(id) };
    const times = clock(id);
    for (const k of new Set([...Object.keys(remote), ...Object.keys(stamps)])) {
      const a = times[k] || (Object.hasOwn(next, k) ? opts.stamp?.(next[k]) || 1 : 0);
      const b = stamps[k] || (Object.hasOwn(remote, k) ? opts.stamp?.(remote[k]) || 1 : 0);
      if (Math.abs(b) > Math.abs(a) || (b < 0 && b === -a)) {
        if (b < 0) delete next[k];
        else if (Object.hasOwn(remote, k)) next[k] = remote[k];
        times[k] = b;
      }
    }
    save(id, next, times);
    if (push) {
      await c.request<void>(path, {
        method: "POST",
        query,
        body: { ...current, CustomPrefs: { ...prefs, [opts.field]: JSON.stringify(next), [meta]: JSON.stringify(times) } },
      });
      reads.get(c)?.delete(path + "/" + id);
    }
  }
  registerSave(name, (id, c) => reconcile(id, c, true));
  function pull(id: string) {
    const token = key(id);
    if (pulled.has(token)) return;
    pulled.add(token);
    reconcile(id, client(), false).catch(() => pulled.delete(token));
  }
  return {
    read,
    set: edit,
    remove: (id, k) => edit(id, k),
    use(enabled = true) {
      const { user } = useAuth();
      const userId = user?.Id ?? "";
      useEffect(() => {
        if (enabled && userId) pull(userId);
      }, [enabled, userId]);
      return useSyncExternalStore(subscribe, () => read(userId));
    },
  };
}
