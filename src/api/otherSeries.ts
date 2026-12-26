// Files Jellyfin numbered alike that are about as long, but aren't the same episode: a
// second season it took for the first ("Show S2 - 01.mkv"), a sister show kept in the same
// folder ("[Group] Show R - 01" beside "[Group] Show - 01"), or OVAs numbered from 1.
// Length can't tell them from copies (see sameEpisode.ts); what the files are called can.

import { describeFile, pathOf, type FileName } from "./fileNames";
import { isApart, namedAsExtra } from "./sameEpisode";
import type { BaseItem } from "./types";

/** An OVA with nearly as many episodes as the season is the show itself, under another name. */
const FEWER = 0.8;

interface Series extends FileName {
  items: BaseItem[];
  numbers: Set<number>;
}

/** Whether two sets of files that share numbers say they're different things. `b` is the larger. */
function differ(a: Series, b: Series): boolean {
  if (![...a.numbers].some((n) => b.numbers.has(n))) return false;
  if (a.season !== b.season) return true;
  if (a.ova !== b.ova && a.numbers.size < b.numbers.size * FEWER) return true;
  // Two groups may name one show differently ("Attack on Titan", "Shingeki no Kyojin"); one group doesn't.
  return Boolean(a.group && a.group === b.group && a.title && b.title && a.title !== b.title);
}

/**
 * Marks the episodes that share a season's numbers but are another season or show by name
 * (`OtherSeries`), so none passes for a copy and gets hidden. The largest set is the
 * season; Jellyfin's numbers stay as they are. `numbered` fills in a number from the file's
 * name, and folders in `editions` are ones you said hold copies.
 */
export function withOtherSeries(episodes: BaseItem[], numbered: (e: BaseItem) => BaseItem, editions: readonly string[] = []): BaseItem[] {
  const seasons = new Map<number, Map<string, Series>>();
  for (const e of episodes) {
    const { ParentIndexNumber: season, IndexNumber: n } = numbered(e);
    const path = pathOf(e);
    if (!season || n === undefined || !path || e.LocationType === "Virtual" || e.SeparateFolder || isApart(e) || namedAsExtra(path)) continue;
    if (editions.some((folder) => path.replace(/\\/g, "/").toLowerCase().startsWith(`${folder}/`))) continue;
    const name = describeFile(path, n);
    // A file that gives no season is where Jellyfin put it.
    const said = { ...name, season: name.season ?? season };
    const key = JSON.stringify([said.group, said.title, said.season, said.ova]);
    const sets = seasons.get(season) ?? new Map<string, Series>();
    const set = sets.get(key) ?? { ...said, items: [], numbers: new Set() };
    set.items.push(e);
    set.numbers.add(n);
    seasons.set(season, sets.set(key, set));
  }

  const other = new Set<BaseItem>();
  for (const [season, sets] of seasons) {
    if (sets.size < 2) continue;
    const bySize = [...sets.values()].sort((a, b) => b.numbers.size - a.numbers.size || Number(b.season === season) - Number(a.season === season));
    const kept: Series[] = [];
    for (const set of bySize) {
      if (kept.some((larger) => differ(set, larger))) set.items.forEach((e) => other.add(e));
      else kept.push(set);
    }
  }
  return other.size ? episodes.map((e) => (other.has(e) ? { ...e, OtherSeries: true } : e)) : episodes;
}
