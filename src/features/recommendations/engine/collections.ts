import type { EngineItem, Feedback, ScoredItem } from "./types";

const releasedAt = (i: EngineItem) => i.released ?? (i.year ? Date.UTC(i.year, 0) : Infinity);

/** Scored low, or a thumbs-down where there's no score. */
const disliked = ({ user }: EngineItem) => (typeof user.rating === "number" ? user.rating <= 4 : user.likes === false);

/** What's offered one film at a time: a film series, or the cuts of a film without one. */
const seriesOf = (i: EngineItem) => (i.type !== "Movie" ? undefined : i.collection ? `series ${i.collection}` : i.film && `film ${i.film}`);

/** The films of a series in order of release, each with its cuts (theatrical, extended) together. */
function partsOf(films: EngineItem[]): EngineItem[][] {
  const parts = new Map<string, EngineItem[]>();
  for (const f of [...films].sort((a, b) => releasedAt(a) - releasedAt(b) || (a.name < b.name ? -1 : 1))) {
    const cuts = parts.get(f.film ?? f.id);
    if (cuts) cuts.push(f);
    else parts.set(f.film ?? f.id, [f]);
  }
  return [...parts.values()];
}

/**
 * Film series, in order: of each one, only the film to watch next stays in the running, so
 * part 3 isn't offered to someone who hasn't seen part 1, and one series can't fill a row.
 * It takes the place its best film earned.
 *
 * That's the film after the last one you've seen (you may have seen the first ones
 * somewhere else), or the first if you haven't started. A later one you turned down is
 * skipped, and once you've seen the last, it's an earlier one you missed. Nothing is offered
 * while you're part-way through a later one, after turning down the first, or if you disliked
 * the last one you saw. Nor is another cut of a film you've seen, series or not.
 */
export function nextInSeries(scored: ScoredItem[], library: EngineItem[], feedback: Feedback): ScoredItem[] {
  const series = new Map<string, EngineItem[]>();
  for (const item of library) {
    const id = seriesOf(item);
    if (!id) continue;
    const films = series.get(id);
    if (films) films.push(item);
    else series.set(id, [item]);
  }

  const best = new Map<string, number>();
  for (const s of scored) {
    const id = seriesOf(s.item);
    if (id) best.set(id, Math.max(best.get(id) ?? -Infinity, s.score));
  }

  const running = new Set(scored.map((s) => s.item.id));
  /** The film to watch next in each series, and the one it follows. */
  const next = new Map<string, { id?: string; after?: EngineItem }>();
  for (const [id, films] of series) {
    if (films.length < 2) continue;
    const parts = partsOf(films);
    const last = parts.map((cuts) => cuts.some((f) => f.user.played)).lastIndexOf(true);
    const following = parts.slice(last + 1);
    const partWay = following.some((cuts) => cuts.some((f) => f.user.progress > 0));
    if (partWay || parts[last]?.some(disliked)) {
      next.set(id, {});
      continue;
    }
    const turnedDown = (cuts: EngineItem[]) => cuts.some((f) => feedback.dismissed[f.id]);
    // Seen the last one: whichever earlier ones were missed.
    const unseen = following.length ? following : parts.filter((cuts) => !cuts.some((f) => f.user.played));
    const part = last < 0 ? parts[0] : unseen.find((cuts) => !turnedDown(cuts));
    next.set(id, {
      id: part && !turnedDown(part) ? part.find((f) => running.has(f.id))?.id : undefined,
      after: part === following[0] ? parts[last]?.find((f) => f.user.played) : undefined,
    });
  }

  return scored.flatMap((s) => {
    const id = seriesOf(s.item);
    const place = id && next.get(id);
    if (!place) return [s];
    if (place.id !== s.item.id) return [];
    const score = best.get(id)!;
    if (!place.after) return [{ ...s, score }];
    const reason = { kind: "series" as const, text: `Next after ${place.after.name}` };
    return [{ ...s, score, reason, reasons: [reason, ...s.reasons] }];
  });
}
