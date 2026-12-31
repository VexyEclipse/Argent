// "More like this", for the rows on Home, a title's page and searches like "like Arrival".

import type { QueryClient } from "@tanstack/react-query";
import { eachFilmOnce } from "@/api/filmCopies";
import { CARD_FIELDS, getItems } from "@/api/jellyfin";
import type { BaseItem } from "@/api/types";
import { libraryQuery } from "./data";
import { similarityIndex, type Features, type SimilarityIndex } from "./engine";
import { copiesIn } from "./input";

export const featuresOf = (item: BaseItem): Features => ({
  id: item.Id,
  genres: item.Genres ?? [],
  tags: item.Tags ?? [],
  studios: (item.Studios ?? []).map((s) => s.Name),
});

const indexes = new WeakMap<BaseItem[], SimilarityIndex>();

/** Worked out once for each fetch of the library. */
export function similarityOf(library: BaseItem[]): SimilarityIndex {
  const index = indexes.get(library) ?? similarityIndex(library.map(featuresOf));
  indexes.set(library, index);
  return index;
}

/** Of a film, a film just as like it is the better answer than a show, and the other way round. */
const OTHER_KIND = 0.8;

/** The titles in the library most like this one, closest first; `keep` narrows them down. */
export async function fetchSimilar(qc: QueryClient, userId: string, id: string, limit: number, keep = (_: BaseItem) => true): Promise<BaseItem[]> {
  // What Home already fetched will do, however old: what titles are like only changes when
  // their details are edited or matched again, and that marks everything as out of date.
  const library = await qc.fetchQuery({ ...libraryQuery(userId), staleTime: Infinity });
  const known = new Map(library.map((i) => [i.Id, i]));
  const item = known.get(id) ?? (await getItems({ ids: [id], fields: ["Genres", "Tags", "Studios"] })).Items[0];
  if (!item) return [];
  const copies = copiesIn(library);
  const near = similarityOf(library)
    .near(featuresOf(item))
    .filter((n) => !copies.get(id)?.includes(n.id) && keep(known.get(n.id)!))
    .map((n) => ({ Id: n.id, value: known.get(n.id)!.Type === item.Type ? n.value : n.value * OTHER_KIND }))
    .sort((a, b) => b.value - a.value);
  const ids = eachFilmOnce(near, copies)
    .slice(0, limit)
    .map((n) => n.Id);
  if (!ids.length) return [];
  // As they are now: whether you've watched them does change.
  const { Items } = await getItems({ ids, fields: CARD_FIELDS });
  const byId = new Map(Items.map((i) => [i.Id, i]));
  return ids.flatMap((i) => byId.get(i) ?? []);
}
