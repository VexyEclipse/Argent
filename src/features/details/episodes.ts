import { folderOf, folderTitle, pathOf } from "@/api/fileNames";
import { partFolders } from "@/api/sameEpisode";
import type { BaseItem } from "@/api/types";
import { isExtraRow } from "@/features/player/seriesTarget";

/**
 * Headings for a season's list that holds more than its own episodes, by the id of the one
 * each goes above: films, OVAs or a sister series follow the season, a folder at a time,
 * and count from 1 again. The season's own episodes get their folder's name too, when it's
 * one folder and says more than "Season 1".
 */
export function partHeadings(episodes: BaseItem[]): Map<string, string> {
  const headings = new Map<string, string>();
  const parts = partFolders(episodes);
  if (!parts.size) return headings;
  const own = episodes.filter((e) => e.IndexNumber !== undefined && !parts.has(folderOf(pathOf(e)) ?? ""));
  const name = folderTitle(pathOf(own[0]));
  if (own[0] === episodes[0] && new Set(own.map((e) => folderOf(pathOf(e)))).size === 1 && !/^season \d+$/i.test(name)) headings.set(own[0].Id, name);
  let last: string | null = null;
  for (const e of episodes) {
    const folder = folderOf(pathOf(e));
    if (folder && folder !== last && parts.has(folder)) headings.set(e.Id, folderTitle(pathOf(e)));
    last = folder;
  }
  return headings;
}

/**
 * Unwatched episodes that come before `targetId` in series order, for "mark the earlier
 * ones watched too". Specials, films kept with the show and episodes that aren't in the
 * library are left alone.
 */
export function earlierUnwatched(episodes: BaseItem[], targetId: string): BaseItem[] {
  const regular = episodes.filter((e) => (e.ParentIndexNumber ?? 1) > 0 && e.LocationType !== "Virtual");
  const index = regular.findIndex((e) => e.Id === targetId);
  if (index <= 0) return [];
  const extra = isExtraRow(regular[index]);
  return regular.slice(0, index).filter((e) => !e.UserData?.Played && (extra || !isExtraRow(e)));
}
