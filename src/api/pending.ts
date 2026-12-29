import { useEffect, useSyncExternalStore } from "react";
import { client } from "./active";
import type { JellyfinClient } from "./client";

type Task = (id: string, c: JellyfinClient) => Promise<void>;
const handlers = new Map<string, Task>();
const running = new Set<string>();
const timers = new Map<string, number>();
const listeners = new Set<() => void>();
let revision = 0;
const notify = () => {
  revision++;
  listeners.forEach((fn) => fn());
};
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};

function current() {
  try {
    return client();
  } catch {
    return undefined;
  }
}
function prefix(id: string, c?: JellyfinClient) {
  return "argent.queue." + encodeURIComponent(c?.serverUrl ?? "") + "." + id + ".";
}
// Claim the legacy key once, so a second server with an identical user id starts empty.
export function accountStorage(base: string, id: string, c = current()) {
  const legacy = base + "." + id;
  if (!id || !c?.serverUrl) return legacy;
  const key = legacy + "@" + encodeURIComponent(c.serverUrl);
  try {
    const old = localStorage.getItem(legacy);
    if (old !== null && localStorage.getItem(key) === null && localStorage.getItem(legacy + ".owner") === null) {
      localStorage.setItem(key, old);
      localStorage.setItem(legacy + ".owner", c.serverUrl);
    }
  } catch {
    /* unavailable storage */
  }
  return key;
}

export function registerSave(name: string, task: Task) {
  handlers.set(name, task);
  const c = current();
  if (c?.userId && typeof window !== "undefined") schedule(c.userId, c, 0);
}
function schedule(id: string, c: JellyfinClient, delay: number) {
  const key = prefix(id, c);
  window.clearTimeout(timers.get(key));
  timers.set(
    key,
    window.setTimeout(() => {
      timers.delete(key);
      void flush(id, c);
    }, delay),
  );
}
export function queueSave(name: string, id: string) {
  const c = current();
  if (!id || !c || (c.userId && c.userId !== id)) return;
  const key = prefix(id, c) + name;
  try {
    localStorage.setItem(key, String(Number(localStorage.getItem(key) || 0) + 1));
  } catch {
    return;
  }
  notify();
  schedule(id, c, 1500);
}
export function pending(id: string, c = current()) {
  if (!id || !c) return [];
  try {
    return Object.keys(localStorage)
      .filter((k) => k.startsWith(prefix(id, c)))
      .map((k) => k.slice(prefix(id, c).length));
  } catch {
    return [];
  }
}
// Serialize read/modify/write requests even when two maps share a preferences document.
async function flush(id: string, c: JellyfinClient) {
  const scope = prefix(id, c);
  if (running.has(scope)) return;
  running.add(scope);
  try {
    for (const name of pending(id, c)) {
      if (current() !== c) return;
      const task = handlers.get(name);
      if (!task) continue;
      const key = scope + name;
      try {
        const version = localStorage.getItem(key);
        if (!version) continue;
        await task(id, c);
        if (localStorage.getItem(key) === version) localStorage.removeItem(key);
        notify();
      } catch {
        /* durable marker survives offline sessions and account changes */
      }
    }
  } finally {
    running.delete(scope);
    if (current() === c && pending(id, c).some((k) => handlers.has(k)) && !timers.has(scope)) schedule(id, c, 30000);
  }
}
/** Give the departing account a chance to finish. Offline jobs remain durable. */
export async function finishSaves() {
  const c = current();
  if (!c?.userId || !pending(c.userId, c).length) return;
  const scope = prefix(c.userId, c);
  window.clearTimeout(timers.get(scope));
  timers.delete(scope);
  const drain = async () => {
    while (current() === c && running.has(scope)) await new Promise((resolve) => window.setTimeout(resolve, 25));
    if (current() === c) await flush(c.userId!, c);
  };
  await Promise.race([drain(), new Promise((resolve) => window.setTimeout(resolve, 1200))]);
}
export function retrySaves(id: string) {
  const c = current();
  if (c?.userId === id && id) schedule(id, c, 0);
}
export function usePending(id: string) {
  useSyncExternalStore(subscribe, () => revision);
  useEffect(() => {
    const retry = () => retrySaves(id);
    retry();
    window.addEventListener("online", retry);
    return () => window.removeEventListener("online", retry);
  }, [id]);
  return pending(id);
}
