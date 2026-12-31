// Recommendation feedback (dismissals, impressions). Stored locally for speed and
// mirrored to the user's Jellyfin DisplayPreferences so it follows them across devices.

import { accountStorage, queueSave, registerSave } from "@/api/pending";
import { client } from "@/api/jellyfin";
import { noteOpened, noteShown, type Feedback } from "./engine";

const PREFS_ID = "argent-recommendations";
const PREFS_CLIENT = "Argent";
const DAY = 86_400_000;

const key = (userId: string) => accountStorage("argent.rec", userId);
const empty = (): Feedback => ({ dismissed: {}, impressions: {} });

let listeners = new Set<() => void>();

export function subscribeFeedback(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

function emit() {
  listeners.forEach((fn) => fn());
}

let cached: { key: string; raw: string | null; value: Feedback } | undefined;

export function readFeedback(userId: string): Feedback {
  try {
    const name = key(userId);
    const raw = localStorage.getItem(name);
    if (cached?.key === name && cached.raw === raw) return cached.value;
    const value = parseFeedback(raw);
    cached = { key: name, raw, value };
    return value;
  } catch {
    return empty();
  }
}

function editFeedback(userId: string): Feedback {
  const { dismissed, impressions } = readFeedback(userId);
  return { dismissed: { ...dismissed }, impressions: { ...impressions } };
}

function parseFeedback(raw: string | null): Feedback {
  try {
    const parsed = JSON.parse(raw || "null");
    if (parsed?.dismissed && parsed?.impressions) return parsed;
  } catch {
    /* ignore */
  }
  return empty();
}

function prune(f: Feedback, now = Date.now()): Feedback {
  // Impressions older than a month no longer matter.
  const impressions = Object.fromEntries(Object.entries(f.impressions).filter(([, v]) => now - v.last < 30 * DAY));
  return { dismissed: f.dismissed, impressions };
}

const undoKey = (id: string) => accountStorage("argent.rec.undone", id);
function removed(id: string): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(undoKey(id)) || "{}");
  } catch {
    return {};
  }
}
function forget(id: string, keys: string[]) {
  const undo = removed(id);
  for (const k of keys) undo[k] = Date.now();
  try {
    localStorage.setItem(undoKey(id), JSON.stringify(undo));
  } catch {
    /* local only */
  }
}
function reconcile(id: string, prefs?: Record<string, string | null>) {
  const read = (k: string): Record<string, number> => JSON.parse(prefs?.[k] || "{}");
  const latest = (a: Record<string, number>, b: Record<string, number>) => {
    const out = { ...a };
    for (const [k, v] of Object.entries(b)) if (Number.isFinite(v)) out[k] = Math.max(out[k] || 0, v);
    return out;
  };
  const undo = latest(removed(id), read("undone"));
  const f = editFeedback(id);
  f.dismissed = latest(f.dismissed, read("dismissed"));
  for (const [k, v] of Object.entries(undo)) if (v >= f.dismissed[k]) delete f.dismissed[k];
  localStorage.setItem(undoKey(id), JSON.stringify(undo));
  writeImpressions(id, f);
  emit();
  return { dismissed: JSON.stringify(f.dismissed), undone: JSON.stringify(undo) };
}

function write(userId: string, f: Feedback) {
  const pruned = prune(f);
  try {
    localStorage.setItem(key(userId), JSON.stringify(pruned));
  } catch {
    /* ignore */
  }
  emit();
  queueSave(PREFS_ID, userId);
}

interface DisplayPreferences {
  Id?: string;
  CustomPrefs?: Record<string, string | null>;
  [k: string]: unknown;
}

const path = "/DisplayPreferences/" + PREFS_ID;
registerSave(PREFS_ID, async (userId, c) => {
  const query = { userId, client: PREFS_CLIENT };
  const prefs = await c.request<DisplayPreferences>(path, { query });
  if (client() !== c) throw new Error("Profile changed");
  const merged = reconcile(userId, prefs?.CustomPrefs);
  await c.request(path, { method: "POST", query, body: { ...prefs, CustomPrefs: { ...prefs?.CustomPrefs, ...merged } } });
});
export async function pullFromServer(userId: string) {
  try {
    const c = client();
    const prefs = await c.request<DisplayPreferences>(path, { query: { userId, client: PREFS_CLIENT } });
    if (client() === c) reconcile(userId, prefs?.CustomPrefs);
  } catch {
    /* offline */
  }
}

export function dismiss(userId: string, itemId: string) {
  const f = editFeedback(userId);
  f.dismissed[itemId] = Date.now();
  write(userId, f);
}

export function undoDismiss(userId: string, itemId: string) {
  const f = editFeedback(userId);
  forget(userId, [itemId]);
  delete f.dismissed[itemId];
  write(userId, f);
}

export function clearDismissed(userId: string) {
  const f = editFeedback(userId);
  forget(userId, Object.keys(f.dismissed));
  f.dismissed = {};
  write(userId, f);
}

/** Impressions only count from tomorrow, so there's nothing on screen to update. */
function writeImpressions(userId: string, f: Feedback) {
  try {
    localStorage.setItem(key(userId), JSON.stringify(prune(f)));
  } catch {
    /* ignore */
  }
}

/** These picks have been on screen, long enough to be looked at. */
export function recordImpressions(userId: string, itemIds: string[]) {
  const f = editFeedback(userId);
  const now = Date.now();
  for (const id of itemIds) f.impressions[id] = noteShown(f.impressions[id], now);
  writeImpressions(userId, f);
}

export function recordOpen(userId: string, itemId: string) {
  const f = editFeedback(userId);
  f.impressions[itemId] = noteOpened(f.impressions[itemId], Date.now());
  writeImpressions(userId, f);
}

export function resetFeedbackListeners() {
  listeners = new Set();
}
