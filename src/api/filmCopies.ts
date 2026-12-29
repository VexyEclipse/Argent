// A film in the library twice (a 4K folder beside a 1080p one, say) is two items to
// Jellyfin. Lists show it once, and its page offers the other files as versions.

import { useMemo } from "react";
import { useLibraryIndex, type IndexEntry } from "./libraryIndex";
import type { BaseItem } from "./types";

export type FilmGroups = Map<string, string[]>;

/**
 * Films that are the same one, by TheMovieDb or IMDb id: every id in a group maps to the
 * whole group. Two films matched to one id by mistake have different lengths, and are left
 * apart; so are a theatrical and a much longer extended cut.
 */
export function filmGroups(index: Pick<IndexEntry, "id" | "type" | "ids" | "minutes">[]): FilmGroups {
  const byId = new Map<string, typeof index>();
  for (const e of index) {
    const key = e.type === "Movie" && (e.ids.Tmdb ? `tmdb:${e.ids.Tmdb}` : e.ids.Imdb ? `imdb:${e.ids.Imdb}` : null);
    if (key) byId.set(key, [...(byId.get(key) ?? []), e]);
  }
  const groups: FilmGroups = new Map();
  for (const same of byId.values()) {
    if (same.length < 2) continue;
    same.sort((a, b) => (a.minutes ?? 0) - (b.minutes ?? 0) || a.id.localeCompare(b.id));
    for (let i = 0; i < same.length; ) {
      const first = same[i++];
      if (!first.minutes) continue;
      const ids = [first.id];
      while (i < same.length && same[i].minutes! / first.minutes < 1.11) ids.push(same[i++].id);
      if (ids.length > 1) for (const id of ids) groups.set(id, ids);
    }
  }
  return groups;
}

/** The list with each film once: the copy that came first. */
export function eachFilmOnce<T extends Pick<BaseItem, "Id">>(items: T[], groups: FilmGroups): T[] {
  if (!groups.size) return items;
  const seen = new Set<string[]>();
  return items.filter((i) => {
    const group = groups.get(i.Id);
    if (!group) return true;
    if (seen.has(group)) return false;
    seen.add(group);
    return true;
  });
}

/** What you've watched, with each film once: its most-played copy, since marking a film marks every copy. */
export function watchedOnce<T extends Pick<BaseItem, "Id" | "UserData">>(films: T[], groups: FilmGroups): T[] {
  const plays = (i: T) => i.UserData?.PlayCount ?? 0;
  return groups.size
    ? eachFilmOnce(
        [...films].sort((a, b) => plays(b) - plays(a)),
        groups,
      )
    : films;
}

/** `load` fetches the library's list if it isn't there yet; without it, copies show until something else has. */
export function useFilmGroups(load = true): FilmGroups {
  const index = useLibraryIndex(load);
  return useMemo(() => filmGroups(index.data ?? []), [index.data]);
}
