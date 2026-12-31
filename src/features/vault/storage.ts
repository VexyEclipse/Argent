import type { JellyfinClient } from "@/api/client";
import { accountStorage } from "@/api/pending";
import { emptyVault, mergeCustomPrefs, normalise, toCustomPrefs, type VaultState } from "./logic";

// Keep the synchronous reader used by cards. The disk snapshot is loaded once per
// account, before subscribers mount. A failed write must never roll back this cache.
const snapshots = new Map<string, VaultState>();
const waiting = new Map<string, Promise<void>>();
// A failed read is different from an empty database. Preserve any unread
// inventory until the next launch can reconcile both copies.
const unread = new Set<string>();
const store = "accounts";
let opening: Promise<IDBDatabase> | undefined;
function database() {
  if (!opening) {
    opening = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("argent-inventory", 1);
      request.onupgradeneeded = () => request.result.createObjectStore(store);
      let failed = false;
      const fail = () => {
        failed = true;
        clearTimeout(timeout);
        reject(new Error("Vault database unavailable"));
      };
      const timeout = setTimeout(fail, 3000);
      request.onblocked = request.onerror = fail;
      request.onsuccess = () => {
        clearTimeout(timeout);
        const db = request.result;
        if (failed) return db.close();
        db.onversionchange = () => { db.close(); opening = undefined; };
        resolve(db);
      };
    });
    opening.catch(() => { opening = undefined; });
  }
  return opening;
}

export function warmVaultStorage() {
  void database().catch(() => { /* prepareVault handles fallback on the actual read */ });
}

async function transaction(key: string, value?: VaultState) {
  const db = await database();
  return new Promise<VaultState | undefined>((resolve, reject) => {
    const tx = db.transaction(store, value ? "readwrite" : "readonly");
    const table = tx.objectStore(store);
    const request = value ? table.put(value, key) : table.get(key);
    tx.oncomplete = () => resolve(value ?? request.result);
    tx.onabort = () => reject(tx.error);
  });
}

function legacy(key: string) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? normalise(JSON.parse(raw)) : undefined;
  } catch { return undefined; }
}

export function cachedVault(key: string) {
  let state = snapshots.get(key);
  if (!state) {
    state = legacy(key) ?? emptyVault();
    snapshots.set(key, state);
  }
  return state;
}

export function persistVault(key: string, value: VaultState) {
  snapshots.set(key, value);
  const previous = waiting.get(key) ?? Promise.resolve();
  const task = previous.catch(() => {}).then(async () => {
    if (snapshots.get(key) !== value) return;
    try {
      if (unread.has(key)) throw new Error("Vault could not be read");
      let prior: string | null = null;
      try { prior = localStorage.getItem(key); } catch { /* IndexedDB may still work */ }
      await transaction(key, value);
      // A legacy or fallback copy is retired only after a committed transaction.
      try { if (prior && localStorage.getItem(key) === prior) localStorage.removeItem(key); } catch { /* the newer timestamps win */ }
    } catch {
      localStorage.setItem(key, JSON.stringify(value));
    }
  });
  waiting.set(key, task);
  const done = () => { if (waiting.get(key) === task) waiting.delete(key); };
  task.then(done, done);
  return task;
}

export async function prepareVault(c: JellyfinClient) {
  if (!c.userId) return;
  const key = accountStorage("argent.vault", c.userId, c);
  if (snapshots.has(key)) return;
  const stored = await transaction(key).catch(() => { unread.add(key); return undefined; });
  if (snapshots.has(key)) return;
  const old = legacy(key);
  const state = stored && old ? mergeCustomPrefs(stored, toCustomPrefs(old)) : stored ?? old ?? emptyVault();
  snapshots.set(key, state);
  if (old && !unread.has(key)) await persistVault(key, state).catch(() => { /* preserve original */ });
}
