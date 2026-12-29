import type { RatingEntry } from "@/features/ratings/logic";
import { isEligible, type EngineInput } from "./engine";

export interface Ranking {
  at: number;
  picks: string[];
  popular: string[];
  duplicates: number;
  skippedPrequels: number;
  owned: number;
}

// Store predictions when made, before later ratings become known. No notes or names are needed.
export function snapshot(at: number, picks: { id: string; owned?: boolean; missingPrerequisite?: boolean }[], popular: string[]): Ranking {
  const first = picks.slice(0, 10);
  const keys = first.map((p) => p.id);
  return {
    at,
    picks: keys,
    popular: popular.slice(0, 10),
    duplicates: keys.length - new Set(keys).size,
    skippedPrequels: first.filter((p) => p.missingPrerequisite).length,
    owned: first.filter((p) => p.owned).length,
  };
}

export function popularTitles(input: Pick<EngineInput, "library" | "feedback">) {
  return input.library
    .filter((i) => isEligible(i, input.feedback))
    .sort((a, b) => (b.communityRating ?? 0) - (a.communityRating ?? 0))
    .map((i) => i.id);
}

export function evaluate(ranking: Ranking, ratings: Record<string, RatingEntry>) {
  const future = new Set(
    Object.entries(ratings)
      .filter(([, r]) => [r, ...(r.history ?? [])].some((row) => row.ratedAt > ranking.at && row.stars >= 9))
      .map(([id]) => id),
  );
  const hits = (list: string[]) => new Set(list.filter((id) => future.has(id))).size;
  return { personal: hits(ranking.picks), community: hits(ranking.popular), total: future.size };
}
