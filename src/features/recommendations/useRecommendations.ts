import { snapshot as rankingSnapshot } from "./evaluation";
import { reactions, muted } from "@/features/hub/state";
import { accountStorage } from "@/api/pending";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";
import type { BaseItem } from "@/api/types";
import { useAuth } from "@/auth/AuthProvider";
import { readRatings, subscribeRatings } from "@/features/ratings/store";
import { dayOf, endOfDay, type Reason, type ScoredItem, type Strength } from "./engine";
import { fetchHistory, fetchPersonHits, libraryQuery } from "./data";
import { dismiss, pullFromServer, readFeedback, subscribeFeedback } from "./feedback";
import { copiesIn, engineInput, startedIds } from "./input";
import { useRanking } from "./useRanking";

export interface UiPick {
  item: BaseItem;
  reason: Reason;
  strength: Strength;
  /** Ids of all its copies, if the library holds it twice. */
  copies?: string[];
}

export interface UiResult {
  recommended: UiPick[];
  discover: UiPick[];
  /** `about`: the title a "Because you watched" row goes by. */
  sections: { id: string; title: string; eyebrow: string; items: UiPick[]; about?: BaseItem }[];
  personalised: boolean;
  topGenres: string[];
  /** Movies + series per genre in this user's library (the server's own counts are unreliable). */
  genreCounts: Map<string, number>;
}

// ---- snapshot -------------------------------------------------------------------
// The library and history queries take seconds on a large server. The last result is
// kept per user and shown immediately on the next visit while a fresh one is computed.

const SNAPSHOT_VERSION = 1;
const snapshotKey = (userId: string) => accountStorage("argent.rec.snapshot", userId);

/** Card fields only; keeps the snapshot small. */
function trim(item: BaseItem): BaseItem {
  const { Overview: _o, Tags: _t, Studios: _s, People: _p, ProviderIds: _i, ...rest } = item;
  return rest;
}

function saveSnapshot(userId: string, r: UiResult) {
  const pick = (p: UiPick) => ({ ...p, item: trim(p.item) });
  try {
    localStorage.setItem(
      snapshotKey(userId),
      JSON.stringify({
        v: SNAPSHOT_VERSION,
        recommended: r.recommended.map(pick),
        discover: r.discover.map(pick),
        sections: r.sections.map((s) => ({ ...s, items: s.items.map(pick), about: s.about && trim(s.about) })),
        personalised: r.personalised,
        topGenres: r.topGenres,
        genreCounts: [...r.genreCounts],
      }),
    );
  } catch {
    /* quota or private mode: just skip the snapshot */
  }
}

function readSnapshot(userId: string): UiResult | null {
  try {
    const s = JSON.parse(localStorage.getItem(snapshotKey(userId)) || "null");
    if (!s || s.v !== SNAPSHOT_VERSION) return null;
    return { ...s, genreCounts: new Map(s.genreCounts) };
  } catch {
    return null;
  }
}

/** What the personal rows were last about ("Because you watched Amber Road"), without working them out again. */
export const savedSections = (userId: string): string[] => (userId && readSnapshot(userId)?.sections.map((s) => `${s.eyebrow} ${s.title}`)) || [];

/** The current time as far as the rows go: it moves on overnight, not while they're in use. */
function useToday() {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const check = () => dayOf(Date.now()) !== dayOf(now) && setNow(Date.now());
    const midnight = window.setTimeout(check, endOfDay(now) - Date.now() + 1000);
    // After a night asleep the timer can be hours late.
    document.addEventListener("visibilitychange", check);
    return () => {
      window.clearTimeout(midnight);
      document.removeEventListener("visibilitychange", check);
    };
  }, [now]);
  return now;
}

// Give the first visible Home requests a head start. Keep both queries in flight
// so other consumers can still join the same library request during this time.
async function afterFirstRows(signal: AbortSignal) {
  await new Promise(resolve => setTimeout(resolve, 64));
  signal.throwIfAborted();
}

/** Library + history are cached separately so a new watch only refetches history. */
export function useRecommendations(enabled = true) {
  const { user } = useAuth();
  const userId = user?.Id ?? "";
  const responses = reactions.use(enabled);
  const [snapshot] = useState(() => (userId ? readSnapshot(userId) : null));

  const feedbackVersion = useSyncExternalStore(subscribeFeedback, () => JSON.stringify(readFeedback(userId).dismissed));
  const myRatings = useSyncExternalStore(subscribeRatings, () => readRatings(userId)).ratings;
  const now = useToday();

  useEffect(() => {
    if (enabled && userId) pullFromServer(userId);
  }, [enabled, userId]);

  const catalog = libraryQuery(userId);
  const library = useQuery({
    ...catalog,
    enabled: enabled && Boolean(userId),
    queryFn: async ({ signal }) => {
      await afterFirstRows(signal);
      return catalog.queryFn({ signal });
    },
  });
  const history = useQuery({
    queryKey: ["rec", "history", userId],
    queryFn: async ({ signal }) => {
      await afterFirstRows(signal);
      return fetchHistory(signal);
    },
    staleTime: 2 * 60_000,
    enabled: enabled && Boolean(userId),
  });

  const copies = useMemo(() => enabled && library.data ? copiesIn(library.data) : new Map<string, string[]>(), [enabled, library.data]);
  const inputs = useMemo(() => enabled && library.data && history.data
    ? engineInput(library.data, history.data, myRatings, now, copies)
    : null, [enabled, library.data, history.data, myRatings, now, copies]);
  const [evaluate] = useState(() => {
    try { return !localStorage.getItem(accountStorage("argent.rec.evaluation", userId)); }
    catch { return false; }
  });
  const people = useQuery({
    queryKey: ["rec", "people", userId, history.data?.signature, library.data?.length, dayOf(now)],
    queryFn: ({ signal }) => fetchPersonHits(inputs!.history, library.data!, readFeedback(userId), now, signal),
    enabled: enabled && Boolean(library.data && history.data),
    staleTime: 10 * 60_000,
    // After watching something, the rows stay up and re-rank on what's known while this is looked up again.
    placeholderData: (before, query) => (query?.queryKey[2] === userId ? before : undefined),
  });

  // If enrichment is slow, keep the last rows or show an initial pass.
  const [provisional, allowProvisional] = useState(false);
  useEffect(() => {
    if (!inputs || people.data || snapshot) return;
    const timer = setTimeout(() => allowProvisional(true), 500);
    return () => clearTimeout(timer);
  }, [inputs, people.data, snapshot]);
  const task = useMemo(() => inputs && (people.data || provisional)
    ? { ...inputs, personHits: people.data ?? new Map<string, string[]>(), feedback: readFeedback(userId), now }
    : null, [inputs, people.data, provisional, feedbackVersion, userId, now]);
  const ranking = useRanking(enabled ? library.data : undefined, task, evaluate && !!people.data);
  const raw = ranking?.result;
  const enriched = !!people.data && ranking?.input === task;
  const result = useMemo<UiResult | null>(() => {
    if (!library.data || !raw) return null;
    const byId = new Map(library.data.map((i) => [i.Id, i]));
    const ui = (list: ScoredItem[]) =>
      list.flatMap((s) => {
        const item = byId.get(s.item.id);
        return item ? [{ item, reason: s.reason, strength: s.strength, copies: copies.get(item.Id) }] : [];
      });
    return {
      recommended: ui(raw.recommended),
      discover: ui(raw.discover),
      sections: raw.sections.map((s) => ({ ...s, items: ui(s.items), about: s.id.startsWith("seed:") ? byId.get(s.id.slice(5)) : undefined })),
      personalised: raw.personalised,
      topGenres: raw.topGenres,
      genreCounts: library.data.reduce((m, i) => {
        i.Genres?.forEach((g) => m.set(g, (m.get(g) ?? 0) + 1));
        return m;
      }, new Map<string, number>()),
    };
  }, [library.data, raw, copies]);

  useEffect(() => {
    if (result && enriched && userId) saveSnapshot(userId, result);
  }, [result, userId, enriched]);

  // A dismissal made before the fresh result lands still hides the title, and so does watching
  // it, whichever copy: coming back from a film, the history is here well before the library.
  const dismissed = readFeedback(userId).dismissed;
  const fromSnapshot = useMemo(() => {
    if (!snapshot) return null;
    const started = history.data && startedIds(history.data);
    const keep = (p: UiPick) => ![p.item.Id, ...(p.copies ?? [])].some((id) => dismissed[id] || started?.has(id));
    return {
      ...snapshot,
      recommended: snapshot.recommended.filter(keep),
      discover: snapshot.discover.filter(keep),
      sections: snapshot.sections.map((s) => ({ ...s, items: s.items.filter(keep) })),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapshot, feedbackVersion, history.data]);

  const source = enabled ? (result ?? fromSnapshot) : null;
  const data = useMemo(() => {
    if (!source) return null;
    const genres = new Set(
      Object.values(responses)
        .filter((v) => v.kind === "More like this")
        .flatMap((v) => v.genres),
    );
    const dislikes = new Set(
      Object.values(responses)
        .filter((v) => v.kind === "Not interested")
        .flatMap((v) => v.genres),
    );
    const boost = (p: UiPick) => Number(p.item.Genres?.some((g) => genres.has(g)) ?? false) - Number(p.item.Genres?.some((g) => dislikes.has(g)) ?? false);
    const apply = (picks: UiPick[]) =>
      picks.filter((p) => ![p.item.Id, ...(p.copies ?? [])].some((k) => muted(responses[k]))).sort((a, b) => boost(b) - boost(a));
    return {
      ...source,
      recommended: apply(source.recommended),
      discover: apply(source.discover),
      sections: source.sections.map((s) => ({ ...s, items: apply(s.items) })),
    };
  }, [source, responses]);
  useEffect(() => {
    // Keep a small prospective sample. Rebuilding the past from today's library would leak later scores.
    if (!raw || !enriched || !result || !data || !history.data || !library.data || !userId || data.recommended.length === 0) return;
    try {
      const key = accountStorage("argent.rec.evaluation", userId);
      if (localStorage.getItem(key)) return;
      const popular = raw.popular.filter((key) => !muted(responses[key]));
      localStorage.setItem(
        key,
        JSON.stringify(
          rankingSnapshot(
            Date.now(),
            data.recommended.map((p) => ({ id: p.item.Id, owned: true })),
            popular,
          ),
        ),
      );
    } catch {
      /* Local evaluation is optional. */
    }
  }, [userId, result, data, history.data, library.data, raw, enriched, responses]);
  return {
    data,
    genres: data ?? snapshot,
    /** Which day the rows are for. */
    day: dayOf(now),
    isLoading: enabled && !data && !(library.error || history.error || people.error),
    error: enabled && (library.error || history.error || people.error),
    retry: () => {
      for (const query of [library, history, people]) if (query.isError) void query.refetch();
    },
    dismiss: (itemId: string) => dismiss(userId, itemId),
  };
}
