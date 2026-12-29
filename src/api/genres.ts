// One genre under several names. TheMovieDb calls it "Science Fiction" for films and
// "Sci-Fi & Fantasy" for shows, other providers "Sci-Fi": shown as one, opening all of them.

import type { BaseItem } from "./types";

type Genre = Pick<BaseItem, "Id" | "Name">;
export type MergedGenre<T extends Genre = BaseItem> = T & {
  /** The other names' ids. */
  Also: string[];
};

/** Genres that take in others: each is left out where the ones it's part of are there. */
const PARTS: Record<string, string[]> = {
  "action & adventure": ["action", "adventure"],
  "sci-fi & fantasy": ["science fiction", "fantasy"],
  "war & politics": ["war"],
};
const SAME: Record<string, string> = { "sci-fi": "science fiction", scifi: "science fiction", "science-fiction": "science fiction" };

const keyOf = (name: string) => {
  const n = name.trim().toLowerCase();
  return SAME[n] ?? n;
};

/** What a genre comes down to, for comparing titles: "Sci-Fi & Fantasy" is science fiction and fantasy. */
export const genreParts = (name: string): string[] => {
  const key = keyOf(name);
  return PARTS[key] ?? [key];
};

export function mergeGenres<T extends Genre>(genres: T[]): MergedGenre<T>[] {
  const groups = new Map<string, T[]>();
  for (const g of genres) {
    const key = keyOf(g.Name);
    if (!PARTS[key]) groups.set(key, [...(groups.get(key) ?? []), g]);
  }
  for (const g of genres) {
    const parts = PARTS[keyOf(g.Name)]?.filter((p) => groups.has(p)) ?? [];
    for (const p of parts) groups.get(p)!.push(g);
    if (PARTS[keyOf(g.Name)] && !parts.length) groups.set(keyOf(g.Name), [g]);
  }
  const merged = [...groups].map(([key, [first, ...rest]]) => {
    // The fullest name leads ("Science Fiction", not "Sci-Fi").
    const lead = [first, ...rest].find((g) => g.Name.toLowerCase() === key) ?? first;
    return { ...lead, Also: [first, ...rest].filter((g) => g.Id !== lead.Id).map((g) => g.Id) };
  });
  // In the order they came.
  const at = new Map(genres.map((g, i) => [g.Id, i]));
  return merged.sort((a, b) => at.get(a.Id)! - at.get(b.Id)!);
}

export const genrePath = (g: { Id: string; Also?: string[] }) => `/genre/${g.Id}${g.Also?.length ? `?also=${g.Also.join(",")}` : ""}`;
