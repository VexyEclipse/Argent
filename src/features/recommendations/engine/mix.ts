import type { Profile } from "./profile";
import { diversify } from "./rerank";
import type { EngineItem, ScoredItem } from "./types";

/** The weight of history at which your own balance counts as much as the library's: about four titles watched lately, or ten a year ago. */
const LIBRARY_PULL = 4;

/** What share of the row is films: your own balance of films and shows, starting out from the library's. */
export function filmShare(profile: Pick<Profile, "typeShare" | "totalWeight">, library: EngineItem[]): number {
  const films = library.filter((i) => i.type === "Movie").length / Math.max(1, library.length);
  return (profile.typeShare.Movie * profile.totalWeight + films * LIBRARY_PULL) / (profile.totalWeight + LIBRARY_PULL);
}

/**
 * The best films and the best shows, each picked among their own kind and dealt out evenly
 * along the row. Scored side by side, whichever you watch a little more of would take every
 * place: its people recur more, and its genres have the names your taste is made of.
 *
 * `spare` more can be asked for without moving the first `count`.
 */
export function mixTypes(scored: ScoredItem[], count: number, share: number, lambda: number, spare = 0): ScoredItem[] {
  const films = scored.filter((s) => s.item.type === "Movie");
  const shows = scored.filter((s) => s.item.type === "Series");
  const total = Math.min(count + spare, films.length + shows.length);
  // A kind with too few left to recommend gives its places to the other.
  const filmsIn = (n: number) => Math.min(films.length, Math.max(n - shows.length, Math.round(n * share)));
  // How far down each may look goes by `count` alone; past that it's simply the next best.
  const pick = (from: ScoredItem[], n: number, places: number) => {
    const pool = 4 * Math.max(1, places);
    return [...diversify(from, Math.min(n, pool), lambda, pool), ...from.slice(pool, Math.max(pool, n))];
  };
  const a = pick(films, filmsIn(total), filmsIn(count));
  const b = pick(shows, total - filmsIn(total), count - filmsIn(count));
  const out: ScoredItem[] = [];
  let used = 0;
  for (let n = 1; n <= total; n++) {
    const film = used < a.length && (Math.round(n * share) > used || n - 1 - used >= b.length);
    out.push(film ? a[used++] : b[n - 1 - used]);
  }
  return out;
}
