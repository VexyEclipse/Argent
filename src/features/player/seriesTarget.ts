import { rowOf } from "@/api/duplicates";
import { pathOf } from "@/api/fileNames";
import { isApart, namedAsExtra } from "@/api/sameEpisode";
import type { BaseItem } from "@/api/types";

/** A numbered episode of a real season: not a special, a film kept with the show, or a creditless opening. */
export const isRegularEpisode = (e: BaseItem) => (e.ParentIndexNumber ?? 0) > 0 && e.IndexNumber !== undefined && !e.SeparateFile && !namedAsExtra(pathOf(e));

/** A film or a file without a number, listed after the season it's kept with. */
export const isExtraRow = (e: BaseItem) => Boolean(e.SeparateFile) || (e.IndexNumber === undefined && e.ParentIndexNumber !== 0);

/** The rows before and after one, nearest first. An episode leads to the next episode, and to a film or the like only when none is left. */
export function rowsAround(list: BaseItem[], row: BaseItem): { before: BaseItem[]; after: BaseItem[] } {
  const inTurn = (rows: BaseItem[]) => {
    const episodes = isExtraRow(row) ? rows : rows.filter((e) => !isExtraRow(e));
    return episodes.length ? episodes : rows;
  };
  const i = list.indexOf(row);
  return { before: inTurn(list.slice(0, i).reverse()), after: inTurn(list.slice(i + 1)) };
}

/** The episodes to go through in turn: a show's seasons, or, where nothing is in one, its other numbered episodes. */
function episodesInTurn(episodes: BaseItem[]): BaseItem[] {
  const proper = episodes.filter((e) => !e.SeparateFile && !namedAsExtra(pathOf(e)));
  const numbered = proper.filter((e) => e.IndexNumber !== undefined);
  const runs = [episodes.filter(isRegularEpisode), numbered.filter((e) => e.ParentIndexNumber === undefined), numbered, proper];
  return runs.find((run) => run.length) ?? [];
}

/**
 * The episode Play starts for a show with nothing left part-way: its first episode if you
 * haven't begun it, else Jellyfin's Next Up. For a new show Next Up offers whatever sorts
 * first, often a webisode, an opening or an episode it couldn't number. A finished show
 * starts over.
 */
export function pickSeriesTarget(listed: BaseItem[], nextUp: BaseItem | undefined): BaseItem | null {
  const episodes = listed.filter((e) => e.LocationType !== "Virtual");
  const run = episodesInTurn(episodes);
  const last = run.reduce((at, e, i) => (e.UserData?.Played ? i : at), -1);
  // Next Up may be a hidden copy, or a clip that took an episode's number.
  const next = nextUp && rowOf(episodes, nextUp.Id);
  // Part-way through a show it's meant, special or not, unless Jellyfin has no number to go by.
  if (last >= 0 && next && nextUp.IndexNumber !== undefined && !isApart(next) && !namedAsExtra(pathOf(next))) return next;
  return run.slice(last + 1).find((e) => !e.UserData?.Played) ?? run[0] ?? next ?? nextUp ?? episodes[0] ?? null;
}
