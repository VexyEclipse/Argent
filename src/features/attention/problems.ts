// What in the library an administrator may want to put right. No network, no DOM.

import { pathOf } from "@/api/fileNames";
import { TICKS_PER_MINUTE } from "@/api/format";
import { namedAsExtra } from "@/api/sameEpisode";
import type { BaseItem } from "@/api/types";

export interface Problems {
  /** Films and shows without a match in any online database: no details, wrong Top 10 links, no filler data. */
  unmatched: BaseItem[];
  noPoster: BaseItem[];
  /** The same film or show as separate items, together. */
  twice: BaseItem[][];
  /** Samples and trailers that became films of their own. */
  clips: BaseItem[];
}

const matchedBy = (item: BaseItem, provider: string) => Object.entries(item.ProviderIds ?? {}).find(([k, v]) => k.toLowerCase() === provider && v)?.[1];
/** An id for the collection a film is in doesn't say which film it is. */
const isMatched = (item: BaseItem) => Object.entries(item.ProviderIds ?? {}).some(([k, v]) => v && !/collection/i.test(k));

/** Which title it is, by the first database both would be matched to. */
function identity(item: BaseItem): string | null {
  for (const provider of item.Type === "Series" ? ["tvdb", "tmdb", "imdb"] : ["tmdb", "imdb"]) {
    const id = matchedBy(item, provider);
    if (id) return `${item.Type}:${provider}:${id}`;
  }
  return null;
}

/** Two cuts of a film are two films: a length apart by more than a tenth isn't a copy. */
function sameLength(a: BaseItem, b: BaseItem) {
  if (!a.RunTimeTicks || !b.RunTimeTicks || a.Type === "Series") return true;
  const ratio = b.RunTimeTicks / a.RunTimeTicks;
  return ratio > 0.9 && ratio < 1.11;
}

export function findProblems(items: BaseItem[]): Problems {
  const titles = items.filter((i) => i.LocationType !== "Virtual");
  const clips = titles.filter((i) => i.Type === "Movie" && namedAsExtra(pathOf(i)));
  const isClip = new Set(clips);
  const real = titles.filter((i) => !isClip.has(i));
  const same = new Map<string, BaseItem[]>();
  for (const item of real) {
    const key = identity(item);
    if (key) same.set(key, [...(same.get(key) ?? []), item]);
  }
  return {
    unmatched: real.filter((i) => !isMatched(i)),
    noPoster: real.filter((i) => !i.ImageTags?.Primary),
    twice: [...same.values()].flatMap((group) => {
      group.sort((a, b) => (a.RunTimeTicks ?? Infinity) - (b.RunTimeTicks ?? Infinity) || a.Id.localeCompare(b.Id));
      const pairs: BaseItem[][] = [];
      for (let i = 0; i < group.length; ) {
        const first = group[i++],
          similar = [first];
        while (i < group.length && sameLength(first, group[i])) similar.push(group[i++]);
        if (similar.length > 1) pairs.push(similar);
      }
      return pairs;
    }),
    clips,
  };
}

/** An episode's file, as much of it as the list shows and its menu needs. */
export type EpisodeFile = Pick<BaseItem, "Id" | "Name" | "Type" | "SeriesId" | "SeriesName" | "ParentIndexNumber" | "IndexNumber" | "Path" | "RunTimeTicks">;

export interface ShowReport {
  id: string;
  name: string;
  /** Samples, trailers and creditless openings Jellyfin counts as episodes. */
  clips: EpisodeFile[];
  /** Episodes with more than one file, each with all its files. */
  twice: EpisodeFile[][];
}

const file = (e: BaseItem): EpisodeFile => ({
  Id: e.Id,
  Name: e.Name,
  Type: "Episode",
  SeriesId: e.SeriesId,
  SeriesName: e.SeriesName,
  ParentIndexNumber: e.ParentIndexNumber,
  IndexNumber: e.IndexNumber,
  Path: pathOf(e),
  RunTimeTicks: e.MediaSources?.[0]?.RunTimeTicks ?? e.RunTimeTicks,
});

/** What's odd about a show's episodes, from its merged list. Null when nothing is. */
export function checkShow(show: Pick<BaseItem, "Id" | "Name">, merged: BaseItem[]): ShowReport | null {
  const clips: EpisodeFile[] = [];
  const twice: EpisodeFile[][] = [];
  for (const row of merged) {
    if (row.LocationType === "Virtual") continue;
    if (namedAsExtra(pathOf(row))) clips.push(file(row));
    for (const clip of row.Clips ?? []) clips.push(file({ SeriesId: row.SeriesId, SeriesName: row.SeriesName, ...clip }));
    if (row.Copies?.length)
      twice.push([
        file(row),
        ...row.Copies.map((c) => ({ ...file(row), Id: c.Id, Path: c.MediaSources?.[0]?.Path ?? c.Path, RunTimeTicks: c.MediaSources?.[0]?.RunTimeTicks })),
      ]);
  }
  return clips.length || twice.length ? { id: show.Id, name: show.Name, clips, twice } : null;
}

/** "3 clips counted as episodes, 12 episodes twice". */
export function describeShow(r: ShowReport): string {
  const parts: string[] = [];
  if (r.clips.length) parts.push(r.clips.length === 1 ? "1 clip counted as an episode" : `${r.clips.length} clips counted as episodes`);
  if (r.twice.length) parts.push(r.twice.length === 1 ? "1 episode more than once" : `${r.twice.length} episodes more than once`);
  return parts.join(", ");
}

/** "Films/Kestrel.mkv": enough of a path to tell two files apart. */
export function shortPath(path: string | undefined, parts = 2): string {
  return (path ?? "").split(/[\\/]/).filter(Boolean).slice(-parts).join("/");
}

/** "12 min", or "40 sec" for a clip. */
export function lengthOf(ticks: number | undefined): string {
  if (!ticks) return "";
  const minutes = ticks / TICKS_PER_MINUTE;
  return minutes < 1 ? `${Math.max(1, Math.round(minutes * 60))} sec` : `${Math.round(minutes)} min`;
}
