import { recommend, type EngineInput } from "./engine";
import { popularTitles } from "./evaluation";

// Only return row-sized results. The full profile and similarity postings stay local.
export function rank(input: EngineInput, evaluate: boolean) {
  const { profile, recommended, sections, discover, personalised } = recommend(input);
  const topGenres = [...profile.genres.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([g]) => g);
  return { recommended, sections, discover, personalised, topGenres, popular: evaluate ? popularTitles(input) : [] };
}
export type RankedRows = ReturnType<typeof rank>;
