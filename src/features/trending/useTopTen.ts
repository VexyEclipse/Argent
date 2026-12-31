import { links } from "@/features/hub/state";
import { useMemo } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { CARD_FIELDS, getItems } from "@/api/jellyfin";
import { useLibraryIndex, type IndexEntry } from "@/api/libraryIndex";
import type { BaseItem } from "@/api/types";
import { buildLookup, findOwned, rankList, type IndexLookup, type Ranked, type TrendEntry, type TrendKind } from "./logic";
import { getTrending, keyPrint, TmdbKeyError, useTmdbKey, useTrendingPrefs } from "./store";

// Telling which trending titles are yours goes through the whole library, name by name, and
// Home asks every time it opens. Both halves are worked out once for each index and each
// list, not once for each visit.
const lookups = new WeakMap<IndexEntry[], IndexLookup>();
function lookupFor(index: IndexEntry[]) {
  let lookup = lookups.get(index);
  if (!lookup) lookups.set(index, (lookup = buildLookup(index)));
  return lookup;
}

const ownedLists = new WeakMap<TrendEntry[], WeakMap<IndexLookup, Map<string, string | undefined>>>();
function ownedIn(entries: TrendEntry[], lookup: IndexLookup) {
  let byLookup = ownedLists.get(entries);
  if (!byLookup) ownedLists.set(entries, (byLookup = new WeakMap()));
  let owned = byLookup.get(lookup);
  if (!owned) byLookup.set(lookup, (owned = new Map(entries.map((e) => [e.key, findOwned(e, lookup)]))));
  return owned;
}

export interface TopRow extends Ranked {
  /** The library item to show, for a title you have. */
  item?: BaseItem;
}

/**
 * A trending list ranked for you: titles in your library as your own cards, the rest
 * (when shown) tagged "Not in library".
 */
export function useTopTen(kind: TrendKind | undefined, limit = 10) {
  const prefs = useTrendingPrefs();
  const { key } = useTmdbKey();
  const enabled = Boolean(kind) && (kind === "anime" || Boolean(key));
  const entries = useQuery({
    queryKey: ["trending", kind, kind === "anime" ? "" : keyPrint(key)],
    queryFn: () => getTrending(kind!, key),
    enabled,
    staleTime: 60 * 60_000,
    retry: (count, e) => !(e instanceof TmdbKeyError) && count < 1,
  });
  const overrides = links.use();
  const index = useLibraryIndex(enabled && !!entries.data?.length);
  const lookup = index.data ? lookupFor(index.data) : null;
  // Without the index (it failed), nothing counts as yours rather than nothing showing.
  const indexDone = !entries.data?.length || Boolean(lookup) || index.isError;

  const ranked = useMemo(() => {
    if (!entries.data || !indexDone) return null;
    const owned = new Map(lookup ? ownedIn(entries.data, lookup) : []);
    for (const [key, value] of Object.entries(overrides)) {
      if (value === "absent") owned.delete(key);
      else if (index.data?.some((i) => i.id === value)) owned.set(key, value);
    }
    return rankList(entries.data, owned, { includeNotOwned: prefs.notOwned, limit });
  }, [entries.data, indexDone, lookup, prefs.notOwned, limit, overrides, index.data]);

  const ids = useMemo(() => (ranked ?? []).flatMap((r) => (r.ownedId ? [r.ownedId] : [])), [ranked]);
  const items = useQuery({
    queryKey: ["trending-items", ids],
    queryFn: () =>
      getItems({ ids, fields: CARD_FIELDS, enableImageTypes: ["Primary", "Backdrop", "Thumb", "Logo"] }).then((r) => new Map(r.Items.map((i) => [i.Id, i]))),
    enabled: ids.length > 0,
    staleTime: 5 * 60_000,
    placeholderData: keepPreviousData,
  });

  const rows = useMemo<TopRow[]>(() => {
    if (!ranked) return [];
    if (ids.length && !items.data) return [];
    // An item the server didn't return (removed since, or hidden from you) isn't yours to play.
    const out: TopRow[] = [];
    for (const r of ranked) {
      const item = r.ownedId ? items.data?.get(r.ownedId) : undefined;
      if (r.ownedId && !item && !prefs.notOwned) continue;
      out.push({ ...r, rank: out.length + 1, ownedId: item ? r.ownedId : undefined, item });
    }
    return out;
  }, [ranked, ids.length, items.data, prefs.notOwned]);

  const pending = enabled && (entries.isPending || (!indexDone && index.isPending) || (ids.length > 0 && items.isPending));
  return { rows, pending, error: entries.error, keyRejected: entries.error instanceof TmdbKeyError };
}
