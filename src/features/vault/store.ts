// The Vault: every show and film you've had in your library, kept after it's gone. Stored
// locally for speed and mirrored to the user's Jellyfin DisplayPreferences so it follows
// them across devices. A check of the library runs every few hours (and on demand); what
// it finds missing is announced once.

import { useEffect, useSyncExternalStore } from "react";
import { client } from "@/api/jellyfin";
import type { BaseItem, User } from "@/api/types";
import { useAuth } from "@/auth/AuthProvider";
import { accountStorage, queueSave, registerSave } from "@/api/pending";
import { readRatings } from "@/features/ratings/store";
import { notify } from "@/platform/notify";
import { getUsers, applyVisibility, usersByShortId } from "./access";
import { forgetPosters, keepPosters } from "./artwork";
import {
  applyScan,
  forget,
  importInto,
  keyOfItem,
  markResetPeak,
  mergeCustomPrefs,
  parseImport,
  pruneRemoved,
  setHidden,
  setVisibility,
  shortId,
  toCustomPrefs,
  type ScanResult,
  type VaultEntry,
  type VaultState,
} from "./logic";
import { accountLifetime } from "@/api/active";
import { cachedVault, persistVault } from "./storage";
import { showToast } from "@/components/Toast";
import { readLibrary } from "./scan";

const PREFS_ID = "argent-vault";
const PREFS_CLIENT = "Argent";
/** How often the library is checked while Argent is open. */
const CHECK_EVERY = 6 * 60 * 60_000;
/** The first check waits until the home page has loaded. */
const FIRST_CHECK_AFTER = 20_000;

export const VAULT_PATH = "/vault";

const storageKey = (userId: string) => accountStorage("argent.vault", userId);
const metaKey = (userId: string) => accountStorage("argent.vault-meta", userId);

const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};
const emit = () => listeners.forEach((fn) => fn());

// ---- the list ---------------------------------------------------------------------------------

export function readVault(userId: string): VaultState {
  return cachedVault(storageKey(userId));
}

function write(userId: string, state: VaultState, sync = true) {
  const key = storageKey(userId);
  void persistVault(key, state).catch(() => {
    if (storageKey(userId) === key) showToast("Vault changes are in memory only. Free some device storage and retry.");
  });
  emit();
  if (!sync) return;
  queueSave(PREFS_ID, userId);
}

interface DisplayPreferences {
  Id?: string;
  CustomPrefs?: Record<string, string | null>;
  [k: string]: unknown;
}

const prefsPath = `/DisplayPreferences/${PREFS_ID}`;

registerSave(PREFS_ID, async (userId, c) => {
  const query = { userId, client: PREFS_CLIENT };
  const current = await c.request<DisplayPreferences>(prefsPath, { query });
  if (client() !== c) throw new Error("Profile changed");
  // Fold in anything another device saved meanwhile before overwriting.
  const local = readVault(userId);
  const merged = mergeCustomPrefs(local, current?.CustomPrefs);
  if (merged !== local) write(userId, merged, false);
  const body: DisplayPreferences = { ...current, CustomPrefs: { ...(current?.CustomPrefs ?? {}), ...toCustomPrefs(merged) } };
  await c.request<void>(prefsPath, { method: "POST", query, body });
});

const pulled = new Set<string>();

/** Merge what other devices saved into the local copy (once per session per user). */
async function pullFromServer(userId: string) {
  if (pulled.has(storageKey(userId))) return;
  pulled.add(storageKey(userId));
  try {
    const c = client();
    const prefs = await c.request<DisplayPreferences>(prefsPath, { query: { userId, client: PREFS_CLIENT } });
    if (c !== client()) return;
    const local = readVault(userId);
    const merged = mergeCustomPrefs(local, prefs?.CustomPrefs);
    if (merged !== local) write(userId, merged, false);
  } catch {
    pulled.delete(storageKey(userId));
  }
}

// ---- when it was checked and visited (this device) --------------------------------------------

export interface VaultMeta {
  /** ms: the last finished check. */
  checkedAt: number;
  /** ms: the last time the Vault was open. Titles missing since then are news. */
  visitedAt: number;
}

// Until this device has started its Vault, nothing counts as news.
const FRESH: VaultMeta = { checkedAt: 0, visitedAt: Number.MAX_SAFE_INTEGER };
let metaCache: { userId: string; raw: string | null; meta: VaultMeta } = { userId: "", raw: null, meta: FRESH };

export function readMeta(userId: string): VaultMeta {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(metaKey(userId));
  } catch {
    /* ignore */
  }
  if (userId === metaCache.userId && raw === metaCache.raw) return metaCache.meta;
  let meta = FRESH;
  try {
    const parsed = JSON.parse(raw || "null");
    if (parsed) meta = { checkedAt: Number(parsed.checkedAt) || 0, visitedAt: Number(parsed.visitedAt) || 0 };
  } catch {
    /* ignore */
  }
  metaCache = { userId, raw, meta };
  return meta;
}

function writeMeta(userId: string, patch: Partial<VaultMeta>) {
  const current = readMeta(userId);
  const next = { ...(current === FRESH ? { checkedAt: 0, visitedAt: Date.now() } : current), ...patch };
  try {
    localStorage.setItem(metaKey(userId), JSON.stringify(next));
  } catch {
    metaCache = { userId, raw: null, meta: next };
  }
  emit();
}

/** A new device: what went missing before it was set up isn't news here. */
function startMeta(userId: string) {
  if (readMeta(userId) === FRESH) writeMeta(userId, {});
}

/** The Vault was looked at: its missing titles are no longer news. */
export function markVisited(userId: string) {
  if (!userId) return;
  const meta = readMeta(userId);
  const news = Object.values(readVault(userId).entries).some((e) => e.missing && e.missing > meta.visitedAt && !e.hidden);
  if (news) writeMeta(userId, { visitedAt: Date.now() });
}

// ---- checking the library ---------------------------------------------------------------------

export interface CheckStatus {
  checking: boolean;
  error: string | null;
}

let status: CheckStatus = { checking: false, error: null };
const setStatus = (next: CheckStatus) => {
  status = next;
  emit();
};

export interface CheckOutcome {
  ok: boolean;
  missing: number;
  returned: number;
  added: number;
}

const inflight = new Map<string, Promise<CheckOutcome>>();

function listNames(names: string[]): string {
  if (names.length <= 3) return names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  return `${names.slice(0, 2).join(", ")} and ${names.length - 2} more`;
}

/** Tells you once when titles leave the library. */
function announce(gone: VaultEntry[]) {
  if (!gone.length) return;
  const names = gone.map((e) => e.name);
  notify({
    title: gone.length === 1 ? `${names[0]} left your library` : `${gone.length} titles left your library`,
    body: gone.length === 1 ? "It's kept in your Vault, with your progress." : `${listNames(names)}. They're kept in your Vault.`,
    path: VAULT_PATH,
    tag: "vault-missing",
  });
}

/** Hides re-added titles again (they came back without their tags), and private ones from new users. */
async function reapply(userId: string, jobs: ScanResult["reapply"], users: User[], signal: AbortSignal) {
  const byShort = usersByShortId(users);
  for (const job of jobs) {
    signal.throwIfAborted();
    const owner = job.owner ? byShort.get(job.owner) : undefined;
    const hideFrom = job.hiddenFrom.map((s) => byShort.get(s)).filter((u): u is User => Boolean(u) && u!.Id !== owner?.Id);
    if (!hideFrom.length) continue;
    const failed = await applyVisibility([{ Id: job.itemId }], hideFrom, owner?.Id).catch(() => [job.itemId]);
    signal.throwIfAborted();
    if (!failed.length)
      write(
        userId,
        setVisibility(
          readVault(userId),
          job.itemId,
          hideFrom.map((u) => shortId(u.Id)),
          owner ? shortId(owner.Id) : undefined,
        ),
      );
  }
}

async function compareInventory(args: Parameters<typeof applyScan>, signal: AbortSignal): Promise<ScanResult> {
  if (args[1].length < 1000 || typeof Worker === "undefined") return applyScan(...args);
  let worker: Worker | undefined;
  let abort: (() => void) | undefined;
  try {
    const job = worker = new Worker(new URL("./scan.worker.ts", import.meta.url), { type: "module" });
    return await new Promise<ScanResult>((resolve, reject) => {
      abort = () => reject(signal.reason);
      signal.addEventListener("abort", abort, { once: true });
      job.onmessage = e => resolve(e.data);
      job.onerror = e => { e.preventDefault(); reject(e); };
      job.onmessageerror = reject;
      job.postMessage(args);
    });
  } catch {
    signal.throwIfAborted();
    return applyScan(...args);
  } finally {
    if (abort) signal.removeEventListener("abort", abort);
    worker?.terminate();
  }
}

/** Checks the library now. One check at a time per user; a second call joins the first. */
export function checkVault(userId: string, admin: boolean, background?: AbortSignal): Promise<CheckOutcome> {
  const key = storageKey(userId);
  const running = inflight.get(key);
  if (running) return running;
  const lifetime = accountLifetime();
  const controller = new AbortController();
  const signal = controller.signal;
  const abort = () => controller.abort();
  lifetime.addEventListener("abort", abort, { once: true });
  background?.addEventListener("abort", abort, { once: true });
  const job = (async (): Promise<CheckOutcome> => {
    setStatus({ checking: true, error: null });
    try {
      const session = client();
      await pullFromServer(userId);
      signal.throwIfAborted();
      const { ratings, removed } = readRatings(userId);
      const users = admin ? await getUsers().catch(() => null) : null;
      const titles = await readLibrary({ tags: admin, signal, ratingOf: (id) => ratings[id]?.stars });
      signal.throwIfAborted();
      if (client() !== session) throw new Error("Profile changed");
      for (const t of titles) if (removed[t.id] && !ratings[t.id]) t.ratingRemoved = true;
      const current = readVault(userId);
      const inLibrary = Object.values(current.entries).filter((e) => !e.missing).length;
      // Nothing at all while the Vault knows a library full of titles: far more likely a
      // server hiccup than everything gone at once. Try again later rather than raise alarms.
      if (!titles.length && inLibrary >= 5) throw new Error("The server didn't list any titles. Trying again later.");
      const options = { tags: admin, users: users?.map((u) => shortId(u.Id)) };
      let result = await compareInventory([current, titles, Date.now(), options], signal);
      signal.throwIfAborted();
      // Allow input and paint between worker deserialization and the IndexedDB copy.
      if (titles.length >= 1000) {
        await new Promise(resolve => setTimeout(resolve, 0));
        signal.throwIfAborted();
      }
      // A local edit or server merge during worker execution wins over the old snapshot.
      const latest = readVault(userId);
      if (latest !== current) result = applyScan(latest, titles, Date.now(), options);
      // Quarantine an abrupt loss for one more matching scan.
      const suspect = metaKey(userId) + ".suspect";
      const losses = result.newlyMissing;
      const groups = new Map<string, number>();
      for (const row of losses) groups.set(row.root ?? "Library", (groups.get(row.root ?? "Library") ?? 0) + 1);
      const signature = JSON.stringify(losses.map((e) => e.id).sort());
      const report = [...groups].map(([k, n]) => k + " · " + n + " unavailable").join(", ");
      if (losses.length >= 5 && localStorage.getItem(suspect) !== signature) {
        localStorage.setItem(suspect, signature);
        throw new Error("Check storage before rescanning. Last good scan retained. " + report);
      }
      localStorage.removeItem(suspect);
      const pruned = pruneRemoved(result.state);
      if (result.changed || pruned !== result.state) write(userId, pruned, result.changed);
      writeMeta(userId, { checkedAt: Date.now() });
      if (losses.length < 5) announce(losses.filter((e) => !e.hidden));
      else notify({ title: "Library changes", body: report, path: VAULT_PATH, tag: "vault-missing" });
      if (users && result.reapply.length) await reapply(userId, result.reapply, users, signal);
      signal.throwIfAborted();
      const present = Object.entries(readVault(userId).entries).filter(([, e]) => !e.missing);
      void keepPosters(
        userId,
        present.map(([key, e]) => ({ key, id: e.id, tag: e.tag })),
        lifetime,
      );
      setStatus({ checking: false, error: null });
      return { ok: true, missing: result.newlyMissing.length, returned: result.returned.length, added: result.added };
    } catch (e) {
      if (!lifetime.aborted) setStatus({ checking: false, error: signal.aborted ? null : e instanceof Error ? e.message : "Couldn't check the library" });
      return { ok: false, missing: 0, returned: 0, added: 0 };
    } finally {
      controller.abort();
      lifetime.removeEventListener("abort", abort);
      background?.removeEventListener("abort", abort);
      inflight.delete(key);
    }
  })();
  inflight.set(key, job);
  return job;
}

/** Runs in the shell: merges other devices' copies and checks the library every few hours. */
export function useVaultSync() {
  const { user, isAdmin } = useAuth();
  const userId = user?.Id ?? "";
  useEffect(() => {
    if (!userId) return;
    if (!inflight.has(storageKey(userId))) setStatus({ checking: false, error: null });
    const automatic = new AbortController();
    let idle = 0;
    let activeAt = 0;
    const touch = () => { activeAt = Date.now(); };
    window.addEventListener("keydown", touch);
    window.addEventListener("scroll", touch, true);
    startMeta(userId);
    void pullFromServer(userId);
    const due = () => {
      window.clearTimeout(idle);
      if (document.hidden || document.documentElement.hasAttribute("data-in-tray") || Date.now() - readMeta(userId).checkedAt < CHECK_EVERY) return;
      if (Date.now() - activeAt < 2000) idle = window.setTimeout(due, 2200);
      else void checkVault(userId, isAdmin, automatic.signal);
    };
    const first = window.setTimeout(due, FIRST_CHECK_AFTER);
    document.addEventListener("visibilitychange", due);
    const every = window.setInterval(due, 30 * 60_000);
    return () => {
      automatic.abort();
      window.removeEventListener("keydown", touch);
      window.removeEventListener("scroll", touch, true);
      document.removeEventListener("visibilitychange", due);
      window.clearTimeout(idle);
      window.clearTimeout(first);
      window.clearInterval(every);
    };
  }, [userId, isAdmin]);
}

// ---- hooks ------------------------------------------------------------------------------------

export function useVault(): VaultState {
  const { user } = useAuth();
  const userId = user?.Id ?? "";
  return useSyncExternalStore(subscribe, () => readVault(userId));
}

export function useVaultMeta(): VaultMeta {
  const { user } = useAuth();
  const userId = user?.Id ?? "";
  return useSyncExternalStore(subscribe, () => readMeta(userId));
}

export const useCheckStatus = () => useSyncExternalStore(subscribe, () => status);

/** Titles that went missing since the Vault was last opened. */
export function useVaultNews(): number {
  const { user } = useAuth();
  const userId = user?.Id ?? "";
  return useSyncExternalStore(subscribe, () => {
    if (!userId) return 0;
    const since = readMeta(userId).visitedAt;
    let n = 0;
    for (const e of Object.values(readVault(userId).entries)) if (e.missing && e.missing > since && !e.hidden) n++;
    return n;
  });
}

// Item id → how many users it's hidden from, for the lock on posters (administrators).
let restricted: { state: VaultState | null; map: Map<string, number> } = { state: null, map: new Map() };

function restrictedMap(state: VaultState): Map<string, number> {
  if (restricted.state === state) return restricted.map;
  const map = new Map<string, number>();
  for (const e of Object.values(state.entries)) if (!e.missing && e.hiddenFrom?.length) map.set(e.id, e.hiddenFrom.length);
  restricted = { state, map };
  return map;
}

/** How many people a title is hidden from (administrators only; 0 otherwise). */
export function useRestriction(itemId: string): number {
  const { user, isAdmin } = useAuth();
  const userId = isAdmin ? (user?.Id ?? "") : "";
  return useSyncExternalStore(subscribe, () => (userId ? (restrictedMap(readVault(userId)).get(itemId) ?? 0) : 0));
}

// ---- actions ----------------------------------------------------------------------------------

export function hideInVault(userId: string, key: string, hidden: boolean) {
  write(userId, setHidden(readVault(userId), key, hidden));
}

export function forgetInVault(userId: string, keys: string[]) {
  write(userId, forget(readVault(userId), keys));
  forgetPosters(userId, keys);
}

/**
 * Titles deleted in Argent leave the Vault (you meant it); a deleted season or episode
 * makes the show's new episode count its complete one.
 */
export function noteDeleted(userId: string, items: Pick<BaseItem, "Id" | "Type" | "SeriesId">[]) {
  let state = readVault(userId);
  const titles = items.filter((i) => i.Type === "Series" || i.Type === "Movie");
  const keys = titles.map((i) => keyOfItem(state, i.Id)).filter((k): k is string => Boolean(k));
  state = forget(state, keys);
  const shows = items.filter((i) => (i.Type === "Season" || i.Type === "Episode") && i.SeriesId).map((i) => i.SeriesId!);
  state = markResetPeak(state, shows);
  write(userId, state);
  forgetPosters(userId, keys);
}

/** After changing who can see titles: the Vault (and the locks on posters) follow at once. */
export function noteVisibility(userId: string, itemIds: string[], hiddenFrom: string[], owner?: string) {
  let state = readVault(userId);
  for (const id of itemIds) state = setVisibility(state, id, hiddenFrom, owner);
  write(userId, state);
}

/** Loads a file saved by Export. Resolves to how many titles were added, or null if it isn't one. */
export function importVaultFile(userId: string, text: string): number | null {
  const incoming = parseImport(text);
  if (!incoming) return null;
  const { state, added } = importInto(readVault(userId), incoming);
  write(userId, state);
  return added;
}

export function resetInventory(id: string, series: string) {
  const state = readVault(id);
  const key = keyOfItem(state, series);
  if (!key) return;
  const entry = state.entries[key];
  write(id, { ...state, entries: { ...state.entries, [key]: { ...entry, peak: undefined, prior: undefined, most: entry.episodes, at: Date.now() } } });
}
