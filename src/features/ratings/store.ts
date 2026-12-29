// Your 1-10 ratings and notes. Stored locally for speed, mirrored to the user's Jellyfin
// DisplayPreferences so they follow them across devices, and the score is also written
// to Jellyfin's own UserData.Rating so other clients see it.

import { accountStorage, queueSave, registerSave } from "@/api/pending";
import { client } from "@/api/jellyfin";
import {
  emptyRatings,
  mergeCustomPrefs,
  mergeStates,
  nextEntry,
  normalise,
  setOrder,
  toCustomPrefs,
  toggleShowcase,
  type RateTarget,
  type RatingsState,
} from "./logic";

const PREFS_ID = "argent-ratings";
const PREFS_CLIENT = "Argent";

const key = (userId: string) => accountStorage("argent.ratings", userId);

let listeners = new Set<() => void>();

export function subscribeRatings(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

function emit() {
  listeners.forEach((fn) => fn());
}

// useSyncExternalStore needs the same object back until something changes.
let cache: { raw: string | null; state: RatingsState } = { raw: null, state: emptyRatings() };

export function readRatings(userId: string): RatingsState {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(key(userId));
  } catch {
    /* ignore */
  }
  if (raw === cache.raw) return cache.state;
  let state = emptyRatings();
  try {
    state = normalise(JSON.parse(raw || "null"));
  } catch {
    /* ignore */
  }
  cache = { raw, state };
  return state;
}

function write(userId: string, state: RatingsState, sync = true) {
  try {
    localStorage.setItem(key(userId), JSON.stringify(state));
  } catch {
    /* ignore */
  }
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
  const merged = mergeCustomPrefs(readRatings(userId), current?.CustomPrefs);
  write(userId, merged, false);
  const body: DisplayPreferences = { ...current, CustomPrefs: { ...(current?.CustomPrefs ?? {}), ...toCustomPrefs(merged) } };
  await c.request<void>(prefsPath, { method: "POST", query, body });
});

/** Merge ratings saved on the server (from other devices) into the local copy. */
export async function pullRatingsFromServer(userId: string) {
  try {
    const c = client();
    const prefs = await c.request<DisplayPreferences>(prefsPath, { query: { userId, client: PREFS_CLIENT } });
    if (client() !== c) return;
    const local = readRatings(userId);
    const merged = mergeCustomPrefs(local, prefs?.CustomPrefs);
    if (JSON.stringify(merged) !== JSON.stringify(local)) write(userId, merged, false);
  } catch {
    /* ignore */
  }
}

// A failed numeric mirror stays queued alongside the canonical score and note.
const mirrorKey = (id: string) => accountStorage("argent.ratingMirror", id);
function mirrorItems(id: string): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(mirrorKey(id)) || "{}");
  } catch {
    return {};
  }
}
function mirror(id: string, item: string) {
  const values = mirrorItems(id);
  values[item] = (values[item] ?? 0) + 1;
  try {
    localStorage.setItem(mirrorKey(id), JSON.stringify(values));
  } catch {
    return;
  }
  queueSave("rating-scores", id);
}
registerSave("rating-scores", async (id, c) => {
  const key = mirrorKey(id);
  for (const [item, revision] of Object.entries(mirrorItems(id))) {
    if (c !== client()) return Promise.reject(new Error("Profile changed"));
    const state = readRatings(id);
    if (state.ratings[item] || state.removed[item]) {
      try {
        await c.request("/UserItems/" + encodeURIComponent(item) + "/UserData", {
          method: "POST",
          query: { userId: id },
          body: { Rating: state.ratings[item]?.stars ?? null },
        });
      } catch (error) {
        // A removed item cannot receive a numeric mirror. Preserve the full rating in preferences.
        if ((error as { status?: number })?.status !== 404) throw error;
      }
    }
    if (c !== client()) throw new Error("Profile changed");
    const fresh = mirrorItems(id);
    if (fresh[item] === revision) {
      delete fresh[item];
      localStorage.setItem(key, JSON.stringify(fresh));
    }
  }
});
export function rate(userId: string, target: RateTarget, input: { stars: number; note?: string; tags?: string[]; spoiler?: boolean }) {
  const s = readRatings(userId);
  const entry = nextEntry(s.ratings[target.id], target, input);
  const removed = { ...s.removed };
  delete removed[target.id];
  write(userId, { ...s, ratings: { ...s.ratings, [target.id]: entry }, removed });
  mirror(userId, target.id);
}

export function skipRating(userId: string, itemId: string) {
  const s = readRatings(userId);
  write(userId, { ...s, skipped: { ...s.skipped, [itemId]: Date.now() } });
}

export function removeRating(userId: string, itemId: string) {
  const s = readRatings(userId);
  const ratings = { ...s.ratings };
  delete ratings[itemId];
  write(userId, { ...s, ratings, removed: { ...s.removed, [itemId]: Date.now() } });
  mirror(userId, itemId);
}

export function togglePinned(userId: string, itemId: string) {
  write(userId, toggleShowcase(readRatings(userId), itemId));
}

/** Your order for titles that share a score (see moveWithinScore). */
export function saveOrder(userId: string, ids: string[]) {
  write(userId, setOrder(readRatings(userId), ids));
}

/** Folds imported ratings in; a newer rating already here is kept. Returns how many changed. */
export function importRatings(userId: string, incoming: RatingsState): number {
  const before = readRatings(userId);
  const merged = mergeStates(before, incoming);
  const changed = Object.keys(merged.ratings).filter((id) => merged.ratings[id] !== before.ratings[id]).length;
  write(userId, merged);
  return changed;
}

export function resetRatingListeners() {
  listeners = new Set();
}

export function relinkRatings(user: string, from: string, to: string, seasons: { Id: string; IndexNumber?: number }[] = []) {
  const state = readRatings(user);
  const ratings = { ...state.ratings };
  const removed = { ...state.removed };
  const at = Date.now();
  const moved = new Map<string, string>();
  for (const [key, entry] of Object.entries(state.ratings)) {
    const season = entry.seriesId === from && entry.seasonNumber != null ? seasons.filter((t) => t.IndexNumber === entry.seasonNumber) : [];
    const target = key === from ? to : season.length === 1 ? season[0].Id : undefined;
    if (!target || removed[target] || (target !== key && ratings[target])) continue;
    if (target !== key) {
      delete ratings[key];
      removed[key] = at;
    }
    ratings[target] = entry.seriesId === from ? { ...entry, seriesId: to } : entry;
    moved.set(key, target);
  }
  if (moved.size) {
    const replace = (ids: string[]) => [...new Set(ids.map((k) => moved.get(k) ?? k))];
    write(user, { ...state, ratings, removed, showcase: { at, ids: replace(state.showcase.ids) }, order: { at, ids: replace(state.order.ids) } });
    for (const next of moved.values()) mirror(user, next);
  }
}
