// A light list of every film and series the user can see: names, ids and whether it's in
// an anime library. Top 10 uses it to tell which trending titles you own, and Smart Search
// to find a title despite a typo. No artwork or user data, so it stays small.

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/auth/AuthProvider";
import { libraryQuery } from "@/features/recommendations/data";
import { TICKS_PER_MINUTE } from "./format";
import { getItems } from "./jellyfin";
import { useLibraryGroups } from "./libraries";
import type { BaseItem } from "./types";

export interface IndexEntry {
  id: string;
  type: "Movie" | "Series";
  name: string;
  original?: string;
  year?: number;
  ids: Record<string, string>;
  minutes?: number;
  anime: boolean;
  animeLibraries?: string[];
}

const PAGE = 2000;

async function allIds(query: Parameters<typeof getItems>[0], signal?: AbortSignal): Promise<BaseItem[]> {
  const out: BaseItem[] = [];
  for (let start = 0; ; start += PAGE) {
    signal?.throwIfAborted();
    const page = await getItems({ ...query, startIndex: start, limit: PAGE, enableTotalRecordCount: true }, signal);
    out.push(...page.Items);
    if (page.Items.length < PAGE || out.length >= page.TotalRecordCount) return out;
  }
}

const LIGHT = { recursive: true, enableImages: false, enableUserData: false, enableImageTypes: undefined, imageTypeLimit: undefined };

export async function fetchLibraryIndex(animeLibraryIds: string[], rich?: Promise<BaseItem[]>, signal?: AbortSignal): Promise<IndexEntry[]> {
  const [items, ...animeLists] = await Promise.all([
    rich ?? allIds({ ...LIGHT, collapseBoxSetItems: false, includeItemTypes: ["Movie", "Series"], fields: ["ProviderIds", "OriginalTitle"] }, signal),
    ...animeLibraryIds.map((parentId) => allIds({ ...LIGHT, parentId, includeItemTypes: ["Movie", "Series"], collapseBoxSetItems: false }, signal)),
  ]);
  const anime = new Map<string, string[]>();
  animeLists.forEach((items, i) => {
    for (const t of items) anime.set(t.Id, [...(anime.get(t.Id) ?? []), animeLibraryIds[i]]);
  });
  return items
    .filter((i) => i.Type === "Movie" || i.Type === "Series")
    .map((i) => ({
      id: i.Id,
      type: i.Type as "Movie" | "Series",
      name: i.Name,
      original: i.OriginalTitle && i.OriginalTitle !== i.Name ? i.OriginalTitle : undefined,
      year: i.ProductionYear,
      ids: i.ProviderIds ?? {},
      minutes: i.RunTimeTicks ? i.RunTimeTicks / TICKS_PER_MINUTE : undefined,
      anime: anime.has(i.Id),
      animeLibraries: anime.get(i.Id),
    }));
}

export function useLibraryIndex(enabled = true) {
  const groups = useLibraryGroups();
  const qc = useQueryClient();
  const id = useAuth().user?.Id ?? "";
  const animeIds = groups.anime.map((l) => l.Id);
  return useQuery({
    queryKey: ["library-index", animeIds],
    queryFn: ({ signal }) => {
      const rich = libraryQuery(id);
      const state = qc.getQueryState(rich.queryKey);
      const available = state && (state.fetchStatus === "fetching" ||
        (!state.isInvalidated && state.data && Date.now() - state.dataUpdatedAt < rich.staleTime));
      return fetchLibraryIndex(animeIds, available ? qc.fetchQuery(rich) : undefined, signal);
    },
    enabled: enabled && !groups.isPending,
    staleTime: 30 * 60_000,
  });
}
