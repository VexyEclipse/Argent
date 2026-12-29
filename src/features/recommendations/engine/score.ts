import { nextInSeries } from "./collections";
import { dayOf, fatigue } from "./impressions";
import { decadeOf, type Profile } from "./profile";
import type { EngineItem, Feedback, Reason, ScoredItem, Signals, Strength, Weights } from "./types";

const DAY = 86_400_000;

export const DEFAULT_WEIGHTS: Weights = {
  genre: 0.24,
  people: 0.17,
  similar: 0.2,
  tags: 0.07,
  studio: 0.04,
  era: 0.07,
  quality: 0.11,
  runtime: 0.03,
  type: 0.05,
  freshness: 0.02,
  impressionPenalty: 0.035,
  negative: 0.12,
  diversity: 0.22,
  rotation: 0.03,
};

/** Stable 0–1 hash of a string; used for the daily rotation jitter. */
export function hash01(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 10_000) / 10_000;
}

/**
 * Whether a title is eligible as a *new* recommendation. Anything the user finished,
 * is part-way through (Continue Watching) or is following (Next Up) is excluded.
 */
export function isEligible(item: EngineItem, feedback: Feedback): boolean {
  if (feedback.dismissed[item.id]) return false;
  if (item.user.played) return false;
  if (item.user.progress > 0) return false;
  if (item.type === "Series" && (item.episodesWatched ?? 0) > 0) return false;
  return true;
}

function topWeighted(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => b - a);
  return Math.min(1, sorted[0] + 0.5 * (sorted[1] ?? 0) + 0.25 * (sorted[2] ?? 0)) / 1.0;
}

function genreScore(item: EngineItem, profile: Profile): number {
  if (!item.genres.length) return 0;
  const affs = item.genres.map((g) => profile.genres.get(g) ?? 0).sort((a, b) => b - a);
  const mean = affs.reduce((a, b) => a + b, 0) / affs.length;
  // Best genre carries most weight; mean penalises titles that are mostly off-taste.
  let score = 0.6 * affs[0] + 0.4 * mean;
  // Genre combinations (the closest Jellyfin has to sub-genres).
  const sorted = [...item.genres].sort();
  let pairBest = 0;
  for (let i = 0; i < sorted.length; i++)
    for (let j = i + 1; j < sorted.length; j++) pairBest = Math.max(pairBest, profile.genrePairs.get(`${sorted[i]}|${sorted[j]}`) ?? 0);
  score = Math.min(1, score + 0.3 * pairBest);
  return score;
}

function eraScore(item: EngineItem, profile: Profile): number {
  const d = decadeOf(item.year);
  if (!d) return 0.3;
  return profile.decades.get(d) ?? 0;
}

function qualityScore(item: EngineItem, profile: Profile): number {
  const community = typeof item.communityRating === "number" ? item.communityRating / 10 : undefined;
  const critic = typeof item.criticRating === "number" ? item.criticRating / 100 : undefined;
  const parts = [community, critic].filter((v): v is number => v !== undefined);
  if (!parts.length) return 0.45;
  const q = parts.reduce((a, b) => a + b, 0) / parts.length;
  // Users who watch well-rated titles get a steeper quality curve.
  const steep = profile.ratingMean > 7 ? 1.4 : 1;
  return Math.max(0, Math.min(1, Math.pow(q, steep)));
}

function runtimeScore(item: EngineItem, profile: Profile): number {
  if (item.type !== "Movie" || !item.runtimeMinutes || !profile.runtimeMedian) return 0.5;
  return Math.exp(-Math.abs(item.runtimeMinutes - profile.runtimeMedian) / 55);
}

function similarScore(item: EngineItem, signals: Signals, seedWeight: Map<string, number>): { value: number; seedIds: string[] } {
  const hits = (signals.similarHits.get(item.id) ?? [])
    .map((h) => ({ id: h.seedId, value: (seedWeight.get(h.seedId) ?? 0) * h.value }))
    .sort((a, b) => b.value - a.value);
  // Like several watched titles is a pattern, not a coincidence. Three at most: a big enough
  // history has something a little like everything.
  const [a = 0, b = 0, c = 0] = hits.map((h) => h.value);
  return { value: Math.min(1, a + 0.25 * b + 0.15 * c), seedIds: hits.slice(0, 2).map((h) => h.id) };
}

function peopleScore(item: EngineItem, profile: Profile, signals: Signals): { value: number; personId?: string } {
  const ids = new Set(signals.personHits.get(item.id) ?? []);
  item.people.forEach((p) => ids.add(p.id));
  let best = 0;
  let personId: string | undefined;
  const values: number[] = [];
  for (const id of ids) {
    const v = profile.people.get(id)?.affinity ?? 0;
    if (!v) continue;
    values.push(v);
    if (v > best) {
      best = v;
      personId = id;
    }
  }
  return { value: topWeighted(values), personId };
}

/**
 * Every reason that applies to a pick, most specific first. Specific evidence beats
 * broad evidence even when it contributes a little less: "Because you watched Arrival"
 * says more than "Matches your taste in Drama". Rows use the alternatives to avoid
 * repeating one reason on every card.
 */
function explain(
  item: EngineItem,
  c: ScoredItem["components"],
  profile: Profile,
  ctx: { seedIds: string[]; personId?: string; seeds: Map<string, Profile["seeds"][number]> },
): Reason[] {
  const out: Reason[] = [];
  const topGenre = [...item.genres].sort((a, b) => (profile.genres.get(b) ?? 0) - (profile.genres.get(a) ?? 0))[0];
  if (c.similar > 0.2)
    for (const id of ctx.seedIds) {
      const seed = ctx.seeds.get(id);
      if (seed) out.push({ kind: "similar", text: `Because you ${seed.watched ? "watched" : "like"} ${seed.item.name}` });
    }
  if (ctx.personId && c.people > 0.3) {
    const p = profile.people.get(ctx.personId);
    if (p)
      out.push({ kind: "person", text: p.role === "Director" ? `Directed by ${p.name}` : p.role === "Writer" ? `Written by ${p.name}` : `With ${p.name}` });
  }
  const sorted = [...item.genres].sort();
  let pair: [string, number] | null = null;
  for (let i = 0; i < sorted.length; i++)
    for (let j = i + 1; j < sorted.length; j++) {
      const v = profile.genrePairs.get(`${sorted[i]}|${sorted[j]}`) ?? 0;
      if (!pair || v > pair[1]) pair = [`${sorted[i]}|${sorted[j]}`, v];
    }
  if (pair && pair[1] > 0.55 && c.genre > 0.5) {
    const [a, b] = pair[0].split("|");
    out.push({ kind: "genre", text: `${a} meets ${b}, as you like it` });
  }
  if (c.tags > 0.5) {
    const t = [...item.tags].sort((a, b) => (profile.tags.get(b) ?? 0) - (profile.tags.get(a) ?? 0))[0];
    if (t) out.push({ kind: "tag", text: `More ${t.toLowerCase()}` });
  }
  if (c.era > 0.75 && c.genre > 0.4 && item.year)
    out.push({ kind: "era", text: topGenre ? `${decadeOf(item.year)}s ${topGenre}, a favourite era` : `From the ${decadeOf(item.year)}s you watch most` });
  if (c.quality > 0.78 && c.genre > 0.35) out.push({ kind: "quality", text: "Highly rated and right up your street" });
  if (c.genre > 0.35 && topGenre) out.push({ kind: "genre", text: `Matches your taste in ${topGenre}` });
  if (c.freshness > 0.5) out.push({ kind: "new", text: "Recently added" });
  if (c.quality > 0.72) out.push({ kind: "quality", text: "Highly rated in your library" });
  out.push({ kind: "explore", text: "Something different" });
  return out;
}

export interface ScoreContext {
  profile: Profile;
  signals: Signals;
  feedback: Feedback;
  weights?: Weights;
  now?: number;
}

/** Ranks what's worth recommending out of the whole library (what you've seen or started tells which film of a series is next). */
export function scoreCandidates(candidates: EngineItem[], ctx: ScoreContext): ScoredItem[] {
  const weights = ctx.weights ?? DEFAULT_WEIGHTS;
  const now = ctx.now ?? Date.now();
  const { profile, signals, feedback } = ctx;
  const day = dayOf(now);
  const seeds = new Map(profile.seeds.map((s) => [s.item.id, s]));
  const maxSeed = profile.seeds[0]?.weight ?? 1;
  const seedWeight = new Map(profile.seeds.map((s) => [s.item.id, s.weight / maxSeed]));
  const coldStart = profile.totalWeight <= 0;

  const scored: ScoredItem[] = [];
  for (const item of candidates) {
    if (!isEligible(item, feedback)) continue;
    const sim = similarScore(item, signals, seedWeight);
    const ppl = peopleScore(item, profile, signals);
    const tagAffs = item.tags
      .map((t) => profile.tags.get(t) ?? 0)
      .sort((a, b) => b - a)
      .slice(0, 3);
    const addedDays = item.dateAdded ? (now - item.dateAdded) / DAY : 999;
    const components: ScoredItem["components"] = {
      genre: genreScore(item, profile),
      people: ppl.value,
      similar: sim.value,
      tags: tagAffs.length ? tagAffs.reduce((a, b) => a + b, 0) / tagAffs.length : 0,
      studio: Math.max(0, ...item.studios.map((s) => profile.studios.get(s) ?? 0)),
      era: eraScore(item, profile),
      quality: qualityScore(item, profile),
      runtime: runtimeScore(item, profile),
      type: coldStart ? 0.5 : Math.max(0.2, profile.typeShare[item.type]),
      freshness: addedDays < 30 ? Math.min(1, 1 - addedDays / 30) : 0,
    };

    let score = 0;
    for (const key of Object.keys(components) as (keyof typeof components)[]) score += components[key] * (weights[key] as number);
    if (coldStart) score = components.quality * 0.6 + components.freshness * 0.25 + hash01(`${item.id}:${day}`) * 0.15;

    // Explicit and implicit negatives.
    const neg = Math.max(0, ...item.genres.map((g) => profile.negativeGenres.get(g) ?? 0), ...item.tags.map((t) => profile.negativeTags.get(t) ?? 0));
    score -= neg * weights.negative;
    // Daily rotation: same day = same order; across days, near-ties trade places.
    score += (hash01(`${item.id}:${day}`) - 0.5) * weights.rotation;

    const reasons: Reason[] = coldStart
      ? [{ kind: "quality", text: components.freshness > 0.3 ? "Recently added" : "Highly rated in your library" }]
      : explain(item, components, profile, { seedIds: sim.seedIds, personId: ppl.personId, seeds });
    scored.push({ item, score, strength: "exploratory", components, reason: reasons[0], reasons });
  }

  // Showings count last, against the film that was shown: it stands in for its whole series.
  const kept = nextInSeries(scored, candidates, feedback)
    .map((s) => ({ ...s, score: s.score - weights.impressionPenalty * fatigue(feedback.impressions[s.item.id], now) }))
    .sort((a, b) => b.score - a.score);
  // Films against films and shows against shows: the row holds some of each (see mix.ts).
  for (const type of ["Movie", "Series"])
    classifyStrength(
      kept.filter((s) => s.item.type === type),
      coldStart,
    );
  return kept;
}

/** Strong = clearly above the pack *and* backed by a specific signal. */
function classifyStrength(scored: ScoredItem[], coldStart: boolean) {
  if (!scored.length) return;
  const at = (q: number) => scored[Math.min(scored.length - 1, Math.floor(scored.length * q))].score;
  const p10 = at(0.1);
  const p35 = at(0.35);
  for (const s of scored) {
    const specific = s.components.similar > 0.3 || s.components.people > 0.4 || s.components.genre > 0.7;
    let strength: Strength = "exploratory";
    if (!coldStart && s.score >= p10 && specific) strength = "strong";
    else if (!coldStart && s.score >= p35) strength = "good";
    s.strength = strength;
  }
}
