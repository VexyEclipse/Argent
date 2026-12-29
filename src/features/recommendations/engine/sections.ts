import { dayOf, endOfDay } from "./impressions";
import { filmShare, mixTypes } from "./mix";
import { buildProfile, libraryStats, topPeople, type Profile } from "./profile";
import { DEFAULT_WEIGHTS, hash01, isEligible, scoreCandidates } from "./score";
import { similarityIndex, type SimilarityIndex } from "./similarity";
import type { EngineItem, Feedback, HistorySignal, ScoredItem, Signals, Weights } from "./types";

const DAY = 86_400_000;

export interface PersonalSection {
  id: string;
  title: string;
  eyebrow: string;
  items: ScoredItem[];
}

export interface RecommendationResult {
  profile: Profile;
  recommended: ScoredItem[];
  discover: ScoredItem[];
  sections: PersonalSection[];
  /** Whether there is enough history for personalised results. */
  personalised: boolean;
}

export interface EngineInput {
  library: EngineItem[];
  history: HistorySignal[];
  personHits: Signals["personHits"];
  feedback: Feedback;
  /** Of `library`. Worth keeping between calls: it only changes when the library does. */
  similarity?: SimilarityIndex;
  weights?: Weights;
  now?: number;
  limits?: { recommended?: number; discover?: number; section?: number; sections?: number };
}

/**
 * Discover: the long tail of the library. Favors titles that have sat unwatched for a
 * while and rate well, with a daily seeded shuffle so it changes every day.
 */
function discover(scored: ScoredItem[], exclude: Set<string>, count: number, now: number): ScoredItem[] {
  const day = dayOf(now);
  const ranked = scored
    .filter((s) => !exclude.has(s.item.id))
    .map((s) => {
      const age = s.item.dateAdded ? (now - s.item.dateAdded) / DAY : 365;
      const overlooked = Math.min(1, age / 180);
      const value = 0.4 * s.components.quality + 0.25 * overlooked + 0.15 * Math.max(0, s.score) + 0.2 * hash01(`${s.item.id}:discover:${day}`);
      return { s, value };
    })
    .sort((a, b) => b.value - a.value)
    .slice(0, count * 3);
  // Shuffle the top band so the row reads as discovery, not a second ranking.
  return ranked
    .map((r) => ({ r, k: hash01(`${r.s.item.id}:${day}:order`) }))
    .sort((a, b) => a.k - b.k)
    .slice(0, count)
    .map(({ r }) => ({
      ...r.s,
      reason: { kind: "explore" as const, text: r.s.item.dateAdded && now - r.s.item.dateAdded > 120 * DAY ? "Overlooked in your library" : "Worth a look" },
    }));
}

/** Use each reason at most twice in a row; later cards fall back to their next-best reason. */
function spreadReasons(list: ScoredItem[], maxRepeats = 2): ScoredItem[] {
  const used = new Map<string, number>();
  return list.map((s) => {
    const reason = s.reasons.find((r) => (used.get(r.text) ?? 0) < maxRepeats) ?? s.reason;
    used.set(reason.text, (used.get(reason.text) ?? 0) + 1);
    return reason === s.reason ? s : { ...s, reason };
  });
}

/** The watched titles each candidate is like. */
function similarTo(seeds: Profile["seeds"], index: SimilarityIndex): Signals["similarHits"] {
  const hits: Signals["similarHits"] = new Map();
  for (const { item } of seeds)
    for (const { id, value } of index.near(item)) {
      const list = hits.get(id);
      if (list) list.push({ seedId: item.id, value });
      else hits.set(id, [{ seedId: item.id, value }]);
    }
  return hits;
}

export function recommend(input: EngineInput): RecommendationResult {
  // The same answer all day, whatever the hour: a row shouldn't move while you use it.
  const now = endOfDay(input.now ?? Date.now());
  const weights = input.weights ?? DEFAULT_WEIGHTS;
  const limits = { recommended: 20, discover: 18, section: 16, sections: 3, ...input.limits };

  // What you turned down today leaves the rows and the rest closes up. It keeps its place
  // until then, and only tomorrow says something about your taste, so nothing else moves.
  const stats = libraryStats(input.library);
  const today = dayOf(now);
  const earlier = Object.entries(input.feedback.dismissed).filter(([, at]) => dayOf(at) < today);
  const feedback: Feedback = { ...input.feedback, dismissed: Object.fromEntries(earlier) };
  const gone = new Set(Object.keys(input.feedback.dismissed).filter((id) => !feedback.dismissed[id]));
  const left = (list: ScoredItem[]) => list.filter((s) => !gone.has(s.item.id));

  const dismissedItems = input.library.filter((i) => feedback.dismissed[i.id]);
  const profile = buildProfile(input.history, stats, feedback, now, dismissedItems);
  const signals = { personHits: input.personHits, similarHits: similarTo(profile.seeds.slice(0, 40), input.similarity ?? similarityIndex(input.library)) };
  const scored = scoreCandidates(input.library, { profile, signals, feedback, weights, now });
  const personalised = profile.totalWeight > 0 && profile.historySize >= 2;

  const spare = scored.length - left(scored).length;
  const mixed = spreadReasons(mixTypes(scored, limits.recommended, filmShare(profile, input.library), weights.diversity, spare));
  const recommended = left(mixed).slice(0, limits.recommended);
  // Not the ones that moved up to fill a gap: the rows below would make way for them.
  const used = new Set(mixed.slice(0, limits.recommended).map((s) => s.item.id));
  // Titles already on screen; each section leads with titles nobody has shown yet.
  const shown = new Set(used);
  const take = (pool: ScoredItem[], minFresh: number): ScoredItem[] | null => {
    const fresh = pool.filter((s) => !shown.has(s.item.id));
    if (fresh.length < minFresh) return null;
    const items = [...fresh, ...pool.filter((s) => shown.has(s.item.id))].slice(0, limits.section);
    items.slice(0, 8).forEach((s) => shown.add(s.item.id));
    return items;
  };

  const sections: PersonalSection[] = [];
  if (personalised) {
    // "Because you watched": strongest recent seeds with enough similar titles.
    for (const seed of profile.seeds.filter((s) => s.watched).slice(0, 6)) {
      if (sections.filter((s) => s.id.startsWith("seed:")).length >= 2) break;
      // The row is about this title, so likeness to it leads and your taste in general settles the rest.
      const like = (s: ScoredItem) => signals.similarHits.get(s.item.id)?.find((h) => h.seedId === seed.item.id)?.value ?? 0;
      const items = take(
        scored
          .filter((s) => like(s) > 0)
          .map((s) => ({ s, by: 0.6 * like(s) + 0.4 * s.score }))
          .sort((a, b) => b.by - a.by)
          .map(({ s }) => s),
        4,
      );
      if (items) sections.push({ id: `seed:${seed.item.id}`, eyebrow: "Because you watched", title: seed.item.name, items });
    }

    // A person whose work recurs in the history and has several unwatched titles.
    for (const person of topPeople(profile).sort((a, b) => b.affinity * b.titles - a.affinity * a.titles)) {
      if (person.titles < 2) continue;
      const items = take(
        scored.filter((s) => input.personHits.get(s.item.id)?.includes(person.id)),
        3,
      );
      if (items) {
        sections.push({
          id: `person:${person.id}`,
          eyebrow: person.role === "Director" ? "From the director" : person.role === "Writer" ? "From the writer" : "Starring",
          title: person.name,
          items,
        });
        break;
      }
    }

    // The genre combination the user returns to most.
    const topPair = [...profile.genrePairs.entries()].sort((a, b) => b[1] - a[1])[0];
    if (topPair && topPair[1] > 0.5) {
      const [a, b] = topPair[0].split("|");
      const items = take(
        scored.filter((s) => s.item.genres.includes(a) && s.item.genres.includes(b)),
        5,
      );
      if (items) sections.push({ id: `pair:${topPair[0]}`, eyebrow: "Your kind of", title: `${a} and ${b}`, items });
    }

    // A favoured decade, when it stands out from the library's own mix.
    const topDecade = [...profile.decades.entries()].sort((a, b) => b[1] - a[1])[0];
    if (topDecade && sections.length < limits.sections + 1) {
      const items = take(
        scored.filter((s) => s.item.year && Math.floor(s.item.year / 10) * 10 === topDecade[0]),
        6,
      );
      if (items) sections.push({ id: `decade:${topDecade[0]}`, eyebrow: "A decade you love", title: `The ${topDecade[0]}s`, items });
    }
  }

  // Prefer sections that don't just repeat the main row.
  const ranked = sections
    .map((s) => ({ s, fresh: s.items.filter((i) => !used.has(i.item.id)).length / s.items.length }))
    .sort((a, b) => b.fresh - a.fresh)
    .slice(0, limits.sections)
    .map(({ s }) => s);

  const discoverExclude = new Set(used);
  ranked.forEach((s) => s.items.slice(0, 6).forEach((i) => discoverExclude.add(i.item.id)));

  return {
    profile,
    recommended,
    discover: left(discover(scored, discoverExclude, limits.discover, now)).filter((s) => !recommended.some((r) => r.item.id === s.item.id)),
    sections: ranked.map((s) => ({ ...s, items: left(s.items) })).filter((s) => s.items.length),
    personalised,
  };
}

export { isEligible };
