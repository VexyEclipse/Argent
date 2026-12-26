// Finding an episode by what someone would type: "113", "S2E5", "2x05" or part of a title.
// No DOM, no network.

import type { BaseItem } from "@/api/types";
import { isRegularEpisode } from "@/features/player/seriesTarget";

/** Shows with at least this many episodes get a box to jump to one. */
export const LONG_SHOW = 25;
/** The most matches offered at once. */
const LIMIT = 8;

export interface EpisodeMatch {
  episode: BaseItem;
  /** Its place counted from the show's first episode, when that's what was asked for. */
  overall?: number;
}

const plain = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

const covers = (e: BaseItem, n: number) => e.IndexNumber !== undefined && n >= e.IndexNumber && n <= (e.IndexNumberEnd ?? e.IndexNumber);

/**
 * Episodes matching what was typed, best first. A bare number means that episode of the season
 * on screen, then that many episodes into the show (how long anime is usually counted), then
 * the same number in other seasons.
 */
export function findEpisodes(all: BaseItem[], query: string, season?: number, nameOf: (e: BaseItem) => string = (e) => e.Name): EpisodeMatch[] {
  const text = query.trim().toLowerCase();
  if (!text) return [];

  const both = /^s(?:eason)?\s*(\d+)[\s.,:·-]*(?:e|ep|episode)\s*(\d+)$/.exec(text) ?? /^(\d+)\s*x\s*(\d+)$/.exec(text);
  if (both) return all.filter((e) => e.ParentIndexNumber === Number(both[1]) && covers(e, Number(both[2]))).map((episode) => ({ episode }));

  const whole = /^s(?:eason)?\s*(\d+)$/.exec(text);
  if (whole) {
    const first = all.find((e) => e.ParentIndexNumber === Number(whole[1]) && e.IndexNumber !== undefined);
    return first ? [{ episode: first }] : [];
  }

  const found = new Map<string, EpisodeMatch>();
  const add = (episode: BaseItem | undefined, overall?: number) => {
    if (episode && !found.has(episode.Id)) found.set(episode.Id, { episode, overall });
  };

  const number = /^(?:#|e|ep|episode)?\s*(\d+)$/.exec(text);
  if (number) {
    const n = Number(number[1]);
    const regular = all.filter(isRegularEpisode);
    add(regular.find((e) => e.ParentIndexNumber === season && covers(e, n)));
    // A file holding two episodes counts as two.
    let count = 0;
    for (const e of regular) {
      const from = count + 1;
      count += (e.IndexNumberEnd ?? e.IndexNumber!) - e.IndexNumber! + 1;
      if (n < from) break;
      // The first season's own number says the same thing.
      if (n <= count) add(e, e.IndexNumber === n ? undefined : n);
    }
    for (const e of regular) if (covers(e, n)) add(e);
  }

  // By title ("86" is a title too): those that start with it first.
  const words = plain(query).split(" ").filter(Boolean);
  if (words.length && (!number || words[0].length > 1)) {
    const named = all.map((e) => ({ e, name: plain(nameOf(e)) })).filter(({ name }) => words.every((w) => name.includes(w)));
    const start = words.join(" ");
    for (const { e, name } of named) if (name.startsWith(start)) add(e);
    for (const { e } of named) add(e);
  }
  return [...found.values()].slice(0, LIMIT);
}
