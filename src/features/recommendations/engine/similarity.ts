// How alike two titles are, worked out from what the library knows about them. Jellyfin has
// a "similar" list of its own, but 10.11 fills it with random titles that share a genre and
// a tag, in random order, so two requests a second apart can have nothing in common.

import { genreParts } from "@/api/genres";
import type { EngineItem } from "./types";

export type Features = Pick<EngineItem, "id" | "genres" | "tags" | "studios">;

export interface Neighbour {
  id: string;
  /** 0–1: 1 is about as alike as two titles in one library get. */
  value: number;
}

export interface SimilarityIndex {
  /** The titles most like this one, closest first. It needn't be in the library itself. */
  near(item: Features): Neighbour[];
}

/** What each kind of feature counts for. Tags say most: "time travel" beats "Drama". */
const BLOCKS = { tag: 0.5, genre: 0.35, studio: 0.15 };
type Block = keyof typeof BLOCKS;

/** About as alike as two films of one series are, so that counts as fully alike. */
const FULL = 0.6;
/** Less alike than this is only sharing a genre. */
const MIN = 0.25;

/** Tags about how a title was made or ends, not what it's like. */
const TRIVIA = /stinger$|^based on |^(anime|sequel|prequel|remake|reboot|spin[ -]?off|short film|woman director)$/;
export const isTrivia = (tag: string) => /^argent-/i.test(tag.trim()) || TRIVIA.test(tag.trim().toLowerCase());

function features(item: Features): Record<Block, Set<string>> {
  const genre = new Set(item.genres.flatMap(genreParts));
  // Some providers say Anime where others say Animation.
  if (genre.has("anime")) genre.add("animation");
  return { tag: new Set(item.tags.filter((t) => !isTrivia(t)).map((t) => t.trim().toLowerCase())), genre, studio: new Set(item.studios) };
}

/** Rare features weigh more than common ones, and each block compares by angle, so long tag lists don't win by length. */
export function similarityIndex(items: Features[]): SimilarityIndex {
  const postings = { tag: new Map(), genre: new Map(), studio: new Map() } as Record<Block, Map<string, { at: number; weight: number }[]>>;
  const blocks = Object.keys(BLOCKS) as Block[];
  const counts = { tag: new Map(), genre: new Map(), studio: new Map() } as Record<Block, Map<string, number>>;
  const all = items.map(features);
  for (const f of all) for (const b of blocks) for (const k of f[b]) counts[b].set(k, (counts[b].get(k) ?? 0) + 1);

  const vector = (f: Record<Block, Set<string>>, b: Block): [string, number][] => {
    // A feature nothing else has can't make two titles alike, so it doesn't count against them either.
    const v = [...f[b]].filter((k) => (counts[b].get(k) ?? 0) > 1).map((k): [string, number] => [k, Math.log(items.length / counts[b].get(k)!)]);
    const length = Math.hypot(...v.map(([, w]) => w)) || 1;
    return v.map(([k, w]) => [k, w / length]);
  };
  all.forEach((f, at) => {
    for (const b of blocks)
      for (const [k, weight] of vector(f, b)) {
        const list = postings[b].get(k);
        if (list) list.push({ at, weight });
        else postings[b].set(k, [{ at, weight }]);
      }
  });

  const here = new Set(items.map((i) => i.id));
  const known = new Map<string, Neighbour[]>();
  return {
    near(item) {
      const before = known.get(item.id);
      if (before) return before;
      if (!here.has(item.id)) {
        // New since the library was fetched: as if it were in there already.
        const out = similarityIndex([...items, item]).near(item);
        known.set(item.id, out);
        return out;
      }
      const sums = new Float64Array(items.length);
      const f = features(item);
      for (const b of blocks) for (const [k, w] of vector(f, b)) for (const p of postings[b].get(k) ?? []) sums[p.at] += BLOCKS[b] * w * p.weight;
      const out: Neighbour[] = [];
      sums.forEach((sum, at) => {
        if (sum / FULL >= MIN && items[at].id !== item.id) out.push({ id: items[at].id, value: sum / FULL });
      });
      out.sort((a, b) => b.value - a.value || (a.id < b.id ? -1 : 1));
      // Only now: past the full mark, closer still comes first.
      for (const n of out) n.value = Math.min(1, n.value);
      known.set(item.id, out);
      return out;
    },
  };
}
