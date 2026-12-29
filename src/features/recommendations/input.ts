// What the engine works from: the library with what you've watched and scored since it was
// fetched laid over it, and your history.

import { eachFilmOnce, filmGroups, type FilmGroups } from "@/api/filmCopies";
import { TICKS_PER_MINUTE } from "@/api/format";
import type { BaseItem } from "@/api/types";
import type { RatingEntry } from "@/features/ratings/logic";
import { toEngineItem, type History } from "./data";
import { dayOf, type EngineItem, type HistorySignal } from "./engine";

type Seen = Pick<History, "signals" | "startedSeries">;

/** Films and shows in the history that you've watched or started. A favourite you haven't watched isn't one. */
export function startedIds({ signals, startedSeries }: Seen): Set<string> {
  return new Set([...signals.filter((s) => s.item.user.played || s.item.user.progress > 0).map((s) => s.item.id), ...startedSeries]);
}

/** Films the library holds twice. */
export const copiesIn = (library: BaseItem[]): FilmGroups =>
  filmGroups(
    library.map((i) => ({
      id: i.Id,
      type: i.Type === "Series" ? "Series" : "Movie",
      ids: i.ProviderIds ?? {},
      minutes: i.RunTimeTicks ? i.RunTimeTicks / TICKS_PER_MINUTE : undefined,
    })),
  );

/** Several copies of one film in the history are one film watched. */
function together(signals: HistorySignal[]): HistorySignal {
  const [first, ...more] = signals;
  if (!more.length) return first;
  const users = signals.map((s) => s.item.user);
  return {
    ...first,
    item: {
      ...first.item,
      user: {
        ...first.item.user,
        played: users.some((u) => u.played),
        progress: Math.max(...users.map((u) => u.progress)),
        favorite: users.some((u) => u.favorite),
        likes: users.find((u) => u.likes != null)?.likes,
        rating: users.find((u) => typeof u.rating === "number")?.rating,
      },
    },
    completion: Math.max(...signals.map((s) => s.completion)),
    plays: Math.max(...signals.map((s) => s.plays)),
    lastPlayed: Math.max(...signals.map((s) => s.lastPlayed ?? 0)) || undefined,
  };
}

/** A film left near the start over a month ago. By whole days, and by the day the rows are for: not in the middle of one. */
const givenUpOn = ({ item, completion, lastPlayed }: HistorySignal, now: number) =>
  item.type === "Movie" && completion < 0.25 && lastPlayed !== undefined && dayOf(now) - dayOf(lastPlayed) > 30;

export function engineInput(
  library: BaseItem[],
  history: Seen,
  ratings: Record<string, Pick<RatingEntry, "stars" | "type" | "ratedAt" | "seriesId">>,
  now = Date.now(),
): { library: EngineItem[]; history: HistorySignal[] } {
  // A film kept twice is one film: watching, starting or scoring either copy counts for both.
  const copies = copiesIn(library);
  const alsoAs = (id: string) => copies.get(id) ?? [id];
  const ratingOf = (id: string) => {
    const r = [id, ...alsoAs(id)].map((i) => ratings[i]).find(Boolean);
    return r && r.type !== "Season" ? r : undefined;
  };
  // Your own scores override the server's, and a rated title counts as seen.
  const withRating = (e: EngineItem): EngineItem => {
    const r = ratingOf(e.id);
    return r ? { ...e, user: { ...e.user, rating: r.stars, played: true } } : e;
  };

  // The library is fetched far less often than the history, so what you just finished or
  // started is only in the latter.
  const watched = new Map(history.signals.map((s) => [s.item.id, s.item.user]));
  const items = library.map((item) => {
    const e = toEngineItem(item);
    const since = watched.get(e.id);
    if (since) e.user = { ...e.user, played: e.user.played || since.played, progress: Math.max(e.user.progress, since.progress) };
    if (history.startedSeries.has(e.id)) e.episodesWatched = Math.max(1, e.episodesWatched ?? 0);
    return withRating(e);
  });
  if (copies.size) {
    const byId = new Map(items.map((e) => [e.id, e]));
    for (const group of new Set(copies.values())) {
      const same = group.map((id) => byId.get(id)!);
      const played = same.some((e) => e.user.played);
      const progress = Math.max(...same.map((e) => e.user.progress));
      for (const e of same) e.user = { ...e.user, played, progress };
    }
  }
  // One of them stands for it.
  const once = new Set(eachFilmOnce(library, copies).map((i) => i.Id));

  const films = new Map<string, HistorySignal[]>();
  for (const s of history.signals) {
    const key = alsoAs(s.item.id)[0];
    films.set(key, [...(films.get(key) ?? []), { ...s, item: withRating(s.item) }]);
  }
  const signals: HistorySignal[] = [...films.values()].map(together).map((s) => ({ ...s, abandoned: givenUpOn(s, now) }));
  // Titles rated here but watched elsewhere still say something about your taste.
  for (const e of items) {
    const r = ratingOf(e.id);
    if (r && once.has(e.id) && !films.has(alsoAs(e.id)[0]))
      signals.push({ item: e, completion: 1, plays: 1, lastPlayed: r.ratedAt, episodes: e.type === "Series" ? 8 : undefined });
  }
  const seasons = new Map<string, number[]>();
  for (const entry of Object.values(ratings))
    if (entry.type === "Season" && entry.seriesId && !ratingOf(entry.seriesId)) {
      seasons.set(entry.seriesId, [...(seasons.get(entry.seriesId) ?? []), entry.stars]);
    }
  for (const e of items) {
    const scores = seasons.get(e.id);
    if (!scores?.length) continue;
    const rating = scores.reduce((a, b) => a + b) / scores.length;
    const signal = signals.find((s) => s.item.id === e.id);
    const item = { ...(signal?.item ?? e), user: { ...(signal?.item ?? e).user, rating } };
    if (signal) signal.item = item;
    else signals.push({ item, completion: 0.6, plays: 1, episodes: scores.length });
  }
  return { library: items.filter((e) => once.has(e.id)), history: signals };
}
