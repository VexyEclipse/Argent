// Files Jellyfin gave the same season and number aren't always the same episode: a sample,
// a creditless opening ("NC/ED 02.mkv") or a "15 Sec. Spot" gets the number in its name,
// and so do films and OVAs kept beside a show. Before copies are merged (duplicates.ts),
// this sorts them out by length: a copy of an episode runs about as long as it does.

import { folderOf, folderSeason, numberInTitle, numbersIn, pathOf } from "./fileNames";
import type { BaseItem } from "./types";

/** Shorter than this share of the episode (or longer than its inverse) isn't a copy of it. */
const SAME_LENGTH = 0.6;
/** Shorter than this share is a clip, whatever it's called. */
const CLIP_LENGTH = 0.25;
/** A file this short (8 minutes, in ticks) says nothing about a season's length when a full episode has its number too. */
const MINI = 8 * 600_000_000;

const EXTRAS_FOLDER =
  /^_?(?:nc(?:[\s._-]*(?:op|ed)s?)?|creditless.*|clean\s*(?:op|ed).*|extras?|bonus.*|(?:video\s*)?samples?|trailers?|teasers?|promos?|pvs?|cms?|menus?|featurettes?|interviews?|clips?)$/i;
const EXTRAS_FILE =
  /(?:^|[^a-z])(?:nc\s?(?:op|ed)|creditless|sample|trailer|teaser|promo|(?:clean|textless)\s?(?:op|ed|opening|ending)|\d+\s*sec\.?\s*spot)(?![a-z])/i;
const OPENING_FILE = /^(?:\[[^\]]*\]\s*)?(?:op|ed|opening|ending)[\s._-]*\d*(?:v\d)?(?:[\s._[(-].*)?$/i;

/** Whether a file's name or folder says it isn't an episode: a sample, a creditless opening, a trailer. */
export function namedAsExtra(path: string | undefined): boolean {
  const parts = (path ?? "").split(/[\\/]/);
  const file = (parts.pop() ?? "").replace(/\.[a-z0-9]{2,4}$/i, "");
  return EXTRAS_FOLDER.test(parts.pop() ?? "") || EXTRAS_FILE.test(file.replace(/[_.]+/g, " ")) || OPENING_FILE.test(file);
}

/** How long a file runs, in ticks; 0 when the server hasn't said. */
const lengthOf = (e: BaseItem) => e.MediaSources?.[0]?.RunTimeTicks || e.RunTimeTicks || 0;

const median = (list: number[]): number => [...list].sort((a, b) => a - b)[Math.floor((list.length - 1) / 2)] ?? 0;

const SAYS_EPISODE = /S\d{1,2}\s*E\d{1,4}|\b\d{1,2}x\d{2,4}\b/i;
/** Whether the file's name gives season and episode. */
const saysEpisode = (path: string | undefined) => SAYS_EPISODE.test(path?.split(/[\\/]/).pop() ?? "");

/** The episodes a folder at a time, without ones that have no file. */
function byFolder(episodes: BaseItem[]): BaseItem[][] {
  const folders = new Map<string, BaseItem[]>();
  for (const e of episodes) {
    const folder = folderOf(pathOf(e));
    if (folder && e.LocationType !== "Virtual") folders.set(folder, [...(folders.get(folder) ?? []), e]);
  }
  return [...folders.values()];
}

/** What a folder's files count by: the number after the words most of their names start with. */
function countedIn(files: BaseItem[]): Map<BaseItem, number> {
  const counts = new Map<string, Set<number>>();
  for (const e of files) for (const { before, n } of numbersIn(pathOf(e))) counts.set(before, (counts.get(before) ?? new Set()).add(n));
  const [name, found] = [...counts].reduce((a, b) => (b[1].size > a[1].size ? b : a), ["", new Set<number>()]);
  const numbers = new Map<BaseItem, number>();
  if (found.size < 2) return numbers;
  for (const e of files) {
    const n = numbersIn(pathOf(e)).find((x) => x.before === name)?.n;
    if (n !== undefined) numbers.set(e, n);
  }
  return numbers;
}

/**
 * Corrects what Jellyfin misread from file names, where the files beside one another show it:
 * - A long show numbered straight through ("Show - 201 - Title"): 201 isn't season 2,
 *   episode 1, nor 001–099 specials. The folder tells by having a round hundred, and the
 *   number before it; seasons numbered 101, 201 start at 1. In a list of only one of
 *   Jellyfin's seasons the number before may be missing: then only the numbers change.
 * - "Episode 06 - Arena Part 1" taken for episode 1, which the folder has already.
 * - "Season 02/Show - S01E01.mkv" beside a season 1 with an S01E01 of its own.
 */
export function withMisreadNumbers(episodes: BaseItem[]): BaseItem[] {
  const fixed = new Map<BaseItem, BaseItem>();
  const id = (season: number | undefined, n: number | undefined) => `${season ?? ""}:${n}`;
  const saidBy = (e: BaseItem) => folderSeason(pathOf(e)?.split(/[\\/]/).slice(-2, -1)[0] ?? "");
  const inOwnFolder = new Set(episodes.filter((e) => e.ParentIndexNumber === saidBy(e)).map((e) => id(e.ParentIndexNumber, e.IndexNumber)));
  const taken = new Set(episodes.filter((e) => e.LocationType !== "Virtual").map((e) => id(e.ParentIndexNumber, e.IndexNumber)));

  for (const files of byFolder(episodes.filter((e) => !namedAsExtra(pathOf(e))))) {
    const counted = countedIn(files);
    const numbers = new Set(counted.values());
    const hundreds = files.filter((e) => e.IndexNumber === 0 && e.ParentIndexNumber && counted.get(e) === e.ParentIndexNumber * 100);
    if (hundreds.length) {
      const whole = hundreds.some((e) => numbers.has(counted.get(e)! - 1));
      for (const [e, n] of counted) fixed.set(e, { ...e, IndexNumber: n, ParentIndexNumber: whole ? 1 : e.ParentIndexNumber });
      continue;
    }

    const right = new Set(files.filter((e) => counted.get(e) === e.IndexNumber).map((e) => id(e.ParentIndexNumber, e.IndexNumber)));
    for (const [e, n] of counted) {
      const at = id(e.ParentIndexNumber, n);
      if (e.IndexNumber === undefined || n === e.IndexNumber || right.has(at) || !right.has(id(e.ParentIndexNumber, e.IndexNumber))) continue;
      if (saysEpisode(pathOf(e))) continue;
      fixed.set(e, { ...e, IndexNumber: n });
      right.add(at);
    }

    const said = saidBy(files[0]);
    if (!said) continue;
    const astray = files.filter((e) => e.ParentIndexNumber && e.IndexNumber !== undefined && e.ParentIndexNumber !== said && saysEpisode(pathOf(e)));
    const free = astray.every((e) => !taken.has(id(said, e.IndexNumber)));
    const known = astray.every((e) => inOwnFolder.has(id(e.ParentIndexNumber, e.IndexNumber)));
    const few = astray.length * 2 < files.filter((e) => e.ParentIndexNumber === said).length;
    if (free && (known || few)) for (const e of astray) fixed.set(e, { ...e, ParentIndexNumber: said, SeasonFromFolder: true });
  }
  return fixed.size ? episodes.map((e) => fixed.get(e) ?? e) : episodes;
}

/**
 * Episodes Jellyfin all gave one number because it read it from a tag ("BD 1080" → 80).
 * Files side by side in a folder, sharing a number their names don't give and naming
 * different ones, take the number in their name instead, in that order.
 */
export function withOwnNumbers(episodes: BaseItem[]): BaseItem[] {
  const sharing = new Map<string, BaseItem[]>();
  for (const e of episodes) {
    const path = pathOf(e);
    const folder = folderOf(path);
    if (!folder || e.IndexNumber === undefined || saysEpisode(path)) continue;
    const key = `${folder}|${e.ParentIndexNumber ?? ""}|${e.IndexNumber}`;
    sharing.set(key, [...(sharing.get(key) ?? []), e]);
  }
  const numbered = new Map<BaseItem, BaseItem>();
  for (const group of sharing.values()) {
    const numbers = group.map((e) => numberInTitle(pathOf(e)));
    // Told apart by their names, none of which says the number they share.
    if (group.length < 2 || new Set(numbers).size < 2 || numbers.includes(group[0].IndexNumber!)) continue;
    const moved = group
      .map((e, i) => ({ ...e, IndexNumber: numbers[i] ?? undefined }))
      .sort((a, b) => (a.IndexNumber ?? Infinity) - (b.IndexNumber ?? Infinity));
    // Each goes in one of the places the group had.
    group.forEach((e, i) => numbered.set(e, moved[i]));
  }
  return numbered.size ? episodes.map((e) => numbered.get(e) ?? e) : episodes;
}

/**
 * Numbers for episodes Jellyfin never numbered ("Show.Episode.17.Title.mkv"), so they can
 * be listed and played in order. A folder's episodes are the files whose names start alike
 * and then count; anything else in it stays without a number. The numbers are a reading of
 * names, good for order only: they never make two files copies of one episode, and one
 * that's already taken in the season is left off.
 */
export function withNumbersFromNames(episodes: BaseItem[]): BaseItem[] {
  const fits = (e: BaseItem) => e.LocationType !== "Virtual" && e.ParentIndexNumber !== 0 && !namedAsExtra(pathOf(e));
  const missing = (e: BaseItem) => e.IndexNumber === undefined && fits(e);
  if (!episodes.some(missing)) return episodes;

  const inSeason = (e: BaseItem) => `${e.ParentIndexNumber ? `s${e.ParentIndexNumber}` : folderOf(pathOf(e))}:`;
  const taken = new Set(episodes.filter((e) => e.IndexNumber !== undefined && !isApart(e)).map((e) => inSeason(e) + e.IndexNumber));
  const numbered = new Map<BaseItem, BaseItem>();
  for (const files of byFolder(episodes.filter(fits))) {
    if (!files.some(missing)) continue;
    const counted = countedIn(files);
    const added: string[] = [];
    for (const e of files.filter(missing)) {
      const n = counted.get(e);
      if (n === undefined || taken.has(inSeason(e) + n)) continue;
      numbered.set(e, { ...e, IndexNumber: n, NumberFromFile: true });
      added.push(inSeason(e) + n);
    }
    added.forEach((key) => taken.add(key));
  }
  return numbered.size ? episodes.map((e) => numbered.get(e) ?? e) : episodes;
}

/**
 * The list with its episodes in order. Jellyfin sorts the ones it couldn't number by
 * whatever title it found, in among or ahead of the others; here, a file in a season that
 * has no number follows the episodes it's kept with. Specials stay where they were.
 */
export function inOrder(episodes: BaseItem[]): BaseItem[] {
  const folder = (e: BaseItem) => folderOf(pathOf(e)) ?? "";
  const parts = partFolders(episodes);
  // A file Jellyfin read nothing from is still filed under a season's id.
  const filed = new Map(episodes.filter((e) => e.IndexNumber !== undefined && e.SeasonId && !e.SeasonFromFolder).map((e) => [e.SeasonId, e.ParentIndexNumber]));
  const season = (e: BaseItem) => e.ParentIndexNumber ?? (e.IndexNumber === undefined ? filed.get(e.SeasonId) : undefined);
  const places = new Map<string, number[]>();
  episodes.forEach((e, i) => {
    if ((e.IndexNumber === undefined && !season(e)) || season(e) === 0 || e.SeparateFolder) return;
    // Files in no season count from 1 in each folder.
    const run = season(e) ? "seasons" : folder(e);
    places.set(run, [...(places.get(run) ?? []), i]);
  });
  const number = (e: BaseItem) => e.IndexNumber ?? Number.MAX_SAFE_INTEGER;
  // What's set apart from a season follows it, a folder at a time.
  const part = (e: BaseItem) => (isApart(e) || parts.has(folder(e)) ? folder(e) : "");
  const out = [...episodes];
  for (const at of places.values()) {
    const sorted = at
      .map((i) => episodes[i])
      .sort((a, b) => (season(a) ?? 0) - (season(b) ?? 0) || part(a).localeCompare(part(b), undefined, { numeric: true }) || number(a) - number(b));
    at.forEach((i, k) => (out[i] = sorted[k]));
  }
  return out;
}

/** Shares its number with an episode it isn't a copy of: a film, an OVA, another season's. */
export const isApart = (e: BaseItem) => Boolean(e.SeparateFile || e.OtherSeries);

/** The folders that hold only films, OVAs or another series set apart from a season, and none of its own episodes. */
export function partFolders(episodes: BaseItem[]): Set<string> {
  const folders = (list: BaseItem[]) => new Set(list.map((e) => folderOf(pathOf(e))).filter((f) => f !== null));
  const own = folders(episodes.filter((e) => !isApart(e) && e.IndexNumber !== undefined));
  return new Set([...folders(episodes.filter(isApart))].filter((f) => !own.has(f)));
}

export interface SortedEpisodes {
  /** The episodes, without the clips; ones that only share a number are marked SeparateFile. */
  episodes: BaseItem[];
  /** Clips by the id of the episode whose number they took. */
  clips: Map<string, BaseItem[]>;
}

/**
 * Sorts out files that share an episode's number (`keyOf`) without being copies of it.
 * The episode is the one closest to its season's usual length. A much shorter file is a
 * clip and leaves the list; one that's just too different (a film, an OVA) stays in it as
 * an episode of its own. A folder that otherwise holds the season's copies may have the
 * odd episode of another length (a double-length finale), which stays a copy.
 */
export function sortByLength(episodes: BaseItem[], keyOf: (e: BaseItem) => string | null, isHere: (e: BaseItem) => boolean): SortedEpisodes {
  const groups = new Map<string, BaseItem[]>();
  for (const e of episodes) {
    const key = keyOf(e);
    if (key && e.LocationType !== "Virtual" && lengthOf(e) > 0) groups.set(key, [...(groups.get(key) ?? []), e]);
  }

  const usual = new Map<number, number>();
  const bySeason = new Map<number, number[]>();
  for (const group of groups.values()) {
    const all = group.filter((e) => !namedAsExtra(pathOf(e))).map(lengthOf);
    const longest = Math.max(...all);
    // A season with a mini episode beside every full one is as long as the full ones.
    const lengths = longest < MINI ? all : all.filter((l) => l >= MINI || l >= CLIP_LENGTH * longest);
    const season = group[0].ParentIndexNumber ?? -1;
    if (lengths.length) bySeason.set(season, [...(bySeason.get(season) ?? []), median(lengths)]);
  }
  for (const [season, lengths] of bySeason) usual.set(season, median(lengths));

  type Odd = { item: BaseItem; episode: BaseItem; ratio: number };
  const odd: Odd[] = [];
  /** Per folder and season: how many files are as long as the episode they share a number with. */
  const matching = new Map<string, number>();
  const placeOf = (e: BaseItem) => `${e.ParentIndexNumber ?? ""}|${folderOf(pathOf(e)) ?? ""}`;
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const proper = group.filter((e) => !namedAsExtra(pathOf(e)));
    const here = (proper.length ? proper : group).filter(isHere);
    const from = here.length ? here : proper.length ? proper : group;
    const season = group[0].ParentIndexNumber ?? -1;
    // Specials have no usual length: the longest is as good a guess as any.
    const target = season > 0 ? (usual.get(season) ?? 0) : 0;
    const off = (e: BaseItem) => (target ? Math.abs(Math.log(lengthOf(e) / target)) : -lengthOf(e));
    const episode = from.reduce((a, b) => (off(b) < off(a) ? b : a));
    for (const item of group) {
      const ratio = lengthOf(item) / lengthOf(episode);
      if (ratio < SAME_LENGTH || ratio > 1 / SAME_LENGTH) odd.push({ item, episode, ratio });
      else {
        matching.set(placeOf(item), (matching.get(placeOf(item)) ?? 0) + 1);
      }
    }
  }
  if (!odd.length) return { episodes, clips: new Map() };

  // A folder's short files are all clips or none of them are.
  const shorts = new Map<string, number[]>();
  for (const { item, ratio } of odd) {
    const folder = folderOf(pathOf(item)) ?? item.Id;
    if (ratio < 1) shorts.set(folder, [...(shorts.get(folder) ?? []), ratio]);
  }
  const clips = new Map<string, BaseItem[]>();
  const clipIds = new Set<string>();
  const separate = new Set<string>();
  for (const { item, episode, ratio } of odd) {
    const folder = folderOf(pathOf(item)) ?? item.Id;
    const special = (item.ParentIndexNumber ?? 0) <= 0;
    if (ratio < 1 && (namedAsExtra(pathOf(item)) || (!special && median(shorts.get(folder) ?? []) < CLIP_LENGTH))) {
      clips.set(episode.Id, [...(clips.get(episode.Id) ?? []), item]);
      clipIds.add(item.Id);
      continue;
    }
    const others = odd.filter((o) => placeOf(o.item) === placeOf(item)).length;
    if (folder !== folderOf(pathOf(episode)) && (matching.get(placeOf(item)) ?? 0) > others) continue;
    separate.add(item.Id);
  }
  return {
    episodes: episodes.filter((e) => !clipIds.has(e.Id)).map((e) => (separate.has(e.Id) ? { ...e, SeparateFile: true } : e)),
    clips,
  };
}
