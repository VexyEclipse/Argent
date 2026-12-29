import { describe, expect, it } from "vitest";
import {
  DEFAULT_WEIGHTS,
  buildProfile,
  engagementWeight,
  libraryStats,
  noteOpened,
  noteShown,
  recommend,
  scoreCandidates,
  support,
  type EngineItem,
  type Feedback,
  type HistorySignal,
  type Signals,
} from ".";

const NOW = Date.UTC(2026, 10, 1);
const DAY = 86_400_000;

let n = 0;
function item(partial: Partial<EngineItem> & { genres?: string[] }): EngineItem {
  n++;
  return {
    id: partial.id ?? `i${n}`,
    type: partial.type ?? "Movie",
    name: partial.name ?? `Title ${n}`,
    genres: partial.genres ?? [],
    tags: partial.tags ?? [],
    studios: partial.studios ?? [],
    people: partial.people ?? [],
    year: partial.year ?? 2010,
    communityRating: partial.communityRating ?? 7,
    released: partial.released,
    collection: partial.collection,
    film: partial.film,
    runtimeMinutes: partial.runtimeMinutes ?? 110,
    dateAdded: partial.dateAdded ?? NOW - 200 * DAY,
    user: { played: false, playCount: 0, progress: 0, favorite: false, ...partial.user },
    episodesWatched: partial.episodesWatched,
    episodesTotal: partial.episodesTotal,
  };
}

const noSignals = (): Signals => ({ personHits: new Map(), similarHits: new Map() });
const noFeedback = (): Feedback => ({ dismissed: {}, impressions: {} });
const watched = (i: EngineItem, daysAgo = 10, plays = 1): HistorySignal => ({ item: i, completion: 1, plays, lastPlayed: NOW - daysAgo * DAY });

describe("engagement", () => {
  it("weights recent, rewatched, favourite titles higher", () => {
    const base = item({ genres: ["Drama"] });
    const recent = engagementWeight(watched(base, 5), NOW);
    const old = engagementWeight(watched(base, 900), NOW);
    const rewatched = engagementWeight(watched(base, 5, 3), NOW);
    const fav = engagementWeight(watched({ ...base, user: { ...base.user, favorite: true } }, 5), NOW);
    expect(recent).toBeGreaterThan(old);
    expect(rewatched).toBeGreaterThan(recent);
    expect(fav).toBeGreaterThan(recent);
  });

  it("treats abandoned and disliked titles as negative", () => {
    const i = item({ genres: ["Horror"] });
    expect(engagementWeight({ item: i, completion: 0.1, plays: 1, abandoned: true }, NOW)).toBeLessThan(0);
    expect(engagementWeight(watched({ ...i, user: { ...i.user, likes: false } }), NOW)).toBeLessThan(0);
  });

  it("needs repetition before a feature is trusted", () => {
    expect(support(1)).toBeLessThan(support(3));
    expect(support(1)).toBeLessThan(0.4);
  });
});

describe("profile", () => {
  it("discounts genres that dominate the whole library", () => {
    const library = [...Array.from({ length: 40 }, () => item({ genres: ["Drama"] })), ...Array.from({ length: 4 }, () => item({ genres: ["Western"] }))];
    const history = [
      watched(item({ genres: ["Drama", "Western"] })),
      watched(item({ genres: ["Drama", "Western"] })),
      watched(item({ genres: ["Drama", "Western"] })),
    ];
    const profile = buildProfile(history, libraryStats(library), noFeedback(), NOW);
    expect(profile.genres.get("Western")!).toBeGreaterThan(profile.genres.get("Drama")!);
  });
});

describe("scoring", () => {
  const sciFi = () => item({ genres: ["Science Fiction", "Thriller"], communityRating: 7.5 });
  const romcom = () => item({ genres: ["Romance", "Comedy"], communityRating: 7.5 });

  it("ranks titles matching repeated preferences above off-taste ones", () => {
    const history = [watched(sciFi()), watched(sciFi()), watched(sciFi()), watched(romcom(), 400)];
    const a = sciFi();
    const b = romcom();
    const profile = buildProfile(history, libraryStats([a, b]), noFeedback(), NOW);
    const ranked = scoreCandidates([a, b], { profile, signals: noSignals(), feedback: noFeedback(), now: NOW });
    expect(ranked[0].item.id).toBe(a.id);
  });

  it("never recommends watched, in-progress, started-series or dismissed titles", () => {
    const history = [watched(sciFi())];
    const done = sciFi();
    done.user.played = true;
    const partial = sciFi();
    partial.user.progress = 0.4;
    const started = item({ type: "Series", genres: ["Science Fiction"], episodesWatched: 3 });
    const dismissed = sciFi();
    const fresh = sciFi();
    const feedback: Feedback = { dismissed: { [dismissed.id]: NOW }, impressions: {} };
    const pool = [done, partial, started, dismissed, fresh];
    const profile = buildProfile(history, libraryStats(pool), feedback, NOW);
    const ids = scoreCandidates(pool, { profile, signals: noSignals(), feedback, now: NOW }).map((s) => s.item.id);
    expect(ids).toEqual([fresh.id]);
  });

  it("uses likeness and people signals, and explains why", () => {
    const seed = item({ name: "Arrival", genres: ["Science Fiction"] });
    const director = { id: "p1", name: "Denis Villeneuve", role: "Director" as const, order: 0 };
    seed.people = [director];
    const second = item({ genres: ["Science Fiction"], people: [director] });
    const history = [watched(seed, 3), watched(second, 20)];
    const similar = item({ genres: ["Drama"] });
    const byDirector = item({ genres: ["Drama"] });
    const plain = item({ genres: ["Drama"] });
    const signals: Signals = {
      personHits: new Map([[byDirector.id, ["p1"]]]),
      similarHits: new Map([[similar.id, [{ seedId: seed.id, value: 0.9 }]]]),
    };
    const pool = [similar, byDirector, plain];
    const profile = buildProfile(history, libraryStats(pool), noFeedback(), NOW);
    const ranked = scoreCandidates(pool, { profile, signals, feedback: noFeedback(), now: NOW });
    expect(ranked.at(-1)!.item.id).toBe(plain.id);
    expect(ranked.find((r) => r.item.id === similar.id)!.reason.text).toContain("Arrival");
    expect(ranked.find((r) => r.item.id === byDirector.id)!.reason.text).toContain("Villeneuve");
  });

  it("demotes titles that keep being shown without being opened", () => {
    const history = [watched(sciFi()), watched(sciFi())];
    const a = sciFi();
    const b = sciFi();
    const feedback: Feedback = { dismissed: {}, impressions: { [a.id]: { count: 6, last: NOW - DAY } } };
    const profile = buildProfile(history, libraryStats([a, b]), feedback, NOW);
    const ranked = scoreCandidates([a, b], { profile, signals: noSignals(), feedback, now: NOW, weights: { ...DEFAULT_WEIGHTS, rotation: 0 } });
    expect(ranked[0].item.id).toBe(b.id);
  });

  it("gives different users different results", () => {
    const pool = [sciFi(), sciFi(), romcom(), romcom()];
    const userA = recommend({
      library: pool,
      history: [watched(sciFi()), watched(sciFi()), watched(sciFi())],
      personHits: new Map(),
      feedback: noFeedback(),
      now: NOW,
    });
    const userB = recommend({
      library: pool,
      history: [watched(romcom()), watched(romcom()), watched(romcom())],
      personHits: new Map(),
      feedback: noFeedback(),
      now: NOW,
    });
    expect(userA.recommended[0].item.genres).toContain("Science Fiction");
    expect(userB.recommended[0].item.genres).toContain("Romance");
  });

  it("falls back to quality and freshness with no history", () => {
    const good = item({ genres: ["Drama"], communityRating: 8.8 });
    const bad = item({ genres: ["Drama"], communityRating: 4.1 });
    const r = recommend({ library: [bad, good], history: [], personHits: new Map(), feedback: noFeedback(), now: NOW });
    expect(r.personalised).toBe(false);
    expect(r.recommended[0].item.id).toBe(good.id);
    expect(r.recommended.every((s) => s.strength === "exploratory")).toBe(true);
  });
});

describe("your ratings", () => {
  const rated = (rating: number) =>
    engagementWeight(
      { item: item({ type: "Movie", user: { played: true, playCount: 1, progress: 1, favorite: false, rating } }), completion: 1, plays: 1, lastPlayed: NOW },
      NOW,
    );
  it("a high score counts for more than an unrated watch", () => {
    const plain = engagementWeight(
      { item: item({ type: "Movie", user: { played: true, playCount: 1, progress: 1, favorite: false } }), completion: 1, plays: 1, lastPlayed: NOW },
      NOW,
    );
    expect(rated(10)).toBeGreaterThan(plain);
    expect(rated(8)).toBeGreaterThan(plain);
  });
  it("a low score becomes a negative signal", () => {
    expect(rated(4)).toBeLessThan(0);
    expect(rated(1)).toBeLessThan(rated(4));
  });
  it("a middling score is no dislike, and rises evenly from low to good", () => {
    const scores = [4, 4.25, 4.5, 5, 5.5, 6, 6.5].map(rated);
    expect(rated(5)).toBeGreaterThan(0);
    for (let i = 1; i < scores.length; i++) {
      expect(scores[i]).toBeGreaterThan(scores[i - 1]);
      expect(scores[i] - scores[i - 1]).toBeLessThan(0.4);
    }
  });
  it("goes by the score, not the like or dislike Jellyfin makes of it", () => {
    const user = { played: true, playCount: 1, progress: 0, favorite: false };
    const weight = (rating: number, likes: boolean | null) => engagementWeight(watched(item({ user: { ...user, rating, likes } })), NOW);
    expect(weight(6, false)).toBe(weight(6, null));
    expect(weight(8, true)).toBe(weight(8, null));
    // Given up on here, then scored: seen since, and the score counts.
    const gaveUp = (score?: number) =>
      engagementWeight({ item: item({ user: { ...user, played: false, progress: 0.1, rating: score } }), completion: 0.1, plays: 1, abandoned: true }, NOW);
    expect(gaveUp()).toBeLessThan(0);
    expect(gaveUp(3)).toBeLessThan(0);
    expect(gaveUp(9)).toBeGreaterThan(gaveUp(6));
    expect(gaveUp(6)).toBeGreaterThan(0.3);
    // Without a score, a thumbs-down from another app still counts.
    expect(engagementWeight(watched(item({ user: { ...user, likes: false } })), NOW)).toBeLessThan(0);
  });
});

describe("what you turn down", () => {
  const animated = (genre: string, tags: string[] = []) => item({ type: "Series", genres: ["Animation", genre], tags });
  const many = (n: number, make: () => EngineItem) => Array.from({ length: n }, make);
  const profileOf = (history: EngineItem[], dismissed: EngineItem[], daysAgo = 0) => {
    const library = [
      ...history,
      ...dismissed,
      ...many(20, () => animated("Drama")),
      ...many(20, () => animated("Comedy")),
      ...many(20, () => item({ genres: ["Crime"] })),
    ];
    const feedback: Feedback = { dismissed: Object.fromEntries(dismissed.map((i) => [i.id, NOW - daysAgo * DAY])), impressions: {} };
    return buildProfile(
      history.map((i) => watched(i)),
      libraryStats(library),
      feedback,
      NOW,
      dismissed,
    );
  };
  const history = many(10, () => animated("Drama"));

  it("lowers the kind, not the favourite genre it came with", () => {
    const { negativeGenres } = profileOf(
      history,
      many(5, () => animated("Comedy")),
    );
    expect(negativeGenres.get("Comedy")!).toBeGreaterThan(0.4);
    expect(negativeGenres.get("Animation") ?? 0).toBe(0);
  });

  it("sees a kind that only the tags name, and ignores production trivia", () => {
    const { negativeTags } = profileOf(
      history,
      many(5, () => animated("Drama", ["isekai", "aftercreditsstinger", "sequel"])),
    );
    expect(negativeTags.get("isekai")!).toBeGreaterThan(0.4);
    expect([...negativeTags.keys()]).toEqual(["isekai"]);
  });

  it("takes one title for what it is, and wears off", () => {
    expect(profileOf(history, [animated("Comedy", ["isekai"])]).negativeTags.size).toBe(0);
    const five = many(5, () => animated("Comedy"));
    expect(profileOf(history, five, 700).negativeGenres.size).toBe(0);
    // However strongly you put it.
    const horror = (rating?: number, likes?: boolean) => {
      const i = item({ genres: ["Horror"], tags: ["slasher"] });
      return { ...i, user: { ...i.user, played: true, rating, likes } };
    };
    for (const one of [horror(1), horror(undefined, false)]) {
      const { negativeGenres, negativeTags } = profileOf([...history, one], []);
      expect(negativeGenres.size + negativeTags.size).toBe(0);
    }
    expect(profileOf([...history, horror(1), horror(2)], []).negativeGenres.get("Horror")!).toBeGreaterThan(0.2);
    // Nor does one that has all but faded, or one you hardly minded, make a second.
    expect(profileOf([...history, horror(1)], [item({ genres: ["Horror"], tags: ["slasher"] })], 1000).negativeGenres.get("Horror") ?? 0).toBeLessThan(0.02);
    expect(profileOf([...history, horror(1), horror(4.3)], []).negativeGenres.get("Horror") ?? 0).toBeLessThan(0.02);
    // Turned down as one copy, watched and scored as the other.
    const copy = { ...horror(1), film: "1" };
    expect(profileOf([...history, copy], [item({ genres: ["Horror"], tags: ["slasher"], film: "1" })]).negativeGenres.size).toBe(0);
  });

  it("isn't taken back by turning down other things", () => {
    const horrors = many(6, () => item({ genres: ["Horror"] }));
    const others = many(18, () => item({ genres: [["Romance", "Family", "War"][n % 3]], tags: [`t${n}`] }));
    const before = profileOf(history, horrors).negativeGenres.get("Horror")!;
    expect(profileOf(history, [...horrors, ...others]).negativeGenres.get("Horror")!).toBeGreaterThan(0.6 * before);
  });

  it("makes little of a tag that a few of many happen to share", () => {
    const mixed = many(24, () => item({ genres: ["Crime"], tags: [`t${n}`] }));
    mixed[3].tags.push("harbour");
    mixed[9].tags.push("harbour");
    expect(profileOf(history, mixed).negativeTags.size).toBe(0);
  });

  it("goes by what's usual in the library too, for what you haven't watched", () => {
    const { negativeGenres } = profileOf(
      many(10, () => item({ genres: ["Crime"] })),
      many(4, () => item({ genres: [n % 2 ? "Drama" : "Western", "Comedy"] })).concat(many(2, () => animated("Comedy"))),
    );
    expect(negativeGenres.get("Comedy")!).toBeGreaterThan(0.2);
    expect(negativeGenres.get("Animation") ?? 0).toBe(0);
  });

  it("puts others of the kind further down", () => {
    const kind = item({ genres: ["Drama", "War"], tags: ["submarine"] });
    const other = item({ genres: ["Drama", "Family"], tags: ["farm"] });
    const wars = many(4, () => item({ genres: ["Drama", "War"], tags: ["submarine"] }));
    const library = [kind, other, ...wars, ...many(20, () => item({ genres: ["Drama"] }))];
    const scores = (dismissed: EngineItem[]) => {
      const feedback: Feedback = { dismissed: Object.fromEntries(dismissed.map((i) => [i.id, NOW - 2 * DAY])), impressions: {} };
      const profile = buildProfile([watched(item({ genres: ["Drama"] }))], libraryStats(library), feedback, NOW, dismissed);
      const ranked = scoreCandidates(library, { profile, signals: noSignals(), feedback, now: NOW });
      return [kind, other].map((i) => ranked.find((s) => s.item.id === i.id)!.score);
    };
    const [kindBefore, otherBefore] = scores([]);
    const [kindAfter, otherAfter] = scores(wars);
    expect(kindAfter).toBeLessThan(kindBefore - 0.03);
    expect(otherAfter).toBeCloseTo(otherBefore, 5);
  });

  it("goes by tags alone where the genres are the same", () => {
    const heist = item({ genres: ["Drama"], tags: ["heist"] });
    const farm = item({ genres: ["Drama"], tags: ["farm"] });
    const heists = many(4, () => item({ genres: ["Drama"], tags: ["heist"] }));
    const library = [heist, farm, ...heists, ...many(20, () => item({ genres: ["Drama"] }))];
    const feedback: Feedback = { dismissed: Object.fromEntries(heists.map((i) => [i.id, NOW - 2 * DAY])), impressions: {} };
    const profile = buildProfile([watched(item({ genres: ["Drama"] }))], libraryStats(library), feedback, NOW, heists);
    expect(profile.negativeGenres.size).toBe(0);
    const ranked = scoreCandidates(library, { profile, signals: noSignals(), feedback, weights: { ...DEFAULT_WEIGHTS, rotation: 0 }, now: NOW });
    const score = (i: EngineItem) => ranked.find((s) => s.item.id === i.id)!.score;
    expect(score(heist)).toBeLessThan(score(farm) - 0.03);
  });
});

describe("a row of films and shows", () => {
  const library = [
    ...Array.from({ length: 60 }, () => item({ genres: ["Crime", "Thriller"], studios: ["A"], tags: ["heist", "police"] })),
    ...Array.from({ length: 140 }, () => item({ type: "Series", genres: ["Animation", "Action & Adventure"], studios: ["B"], tags: ["magic", "school"] })),
  ];
  const films = library.filter((i) => i.type === "Movie");
  const shows = library.filter((i) => i.type === "Series");
  const rowFor = (nFilms: number, nShows: number) => {
    const seen = new Set([...films.slice(0, nFilms), ...shows.slice(0, nShows)]);
    const history = [...seen].map((i) => ({ ...watched(i), episodes: i.type === "Series" ? 12 : undefined }));
    return recommend({
      library: library.map((i) => (seen.has(i) ? { ...i, user: { ...i.user, played: true } } : i)),
      history,
      personHits: new Map(),
      feedback: noFeedback(),
      now: NOW,
    }).recommended;
  };
  const share = (row: ReturnType<typeof rowFor>) => row.filter((s) => s.item.type === "Movie").length / row.length;

  it("keeps your balance", () => {
    expect(share(rowFor(12, 28))).toBeGreaterThanOrEqual(0.2);
    expect(share(rowFor(12, 28))).toBeLessThanOrEqual(0.4);
    expect(share(rowFor(28, 12))).toBeGreaterThanOrEqual(0.55);
  });

  it("mixes them along the row, not one after the other", () => {
    const first = rowFor(20, 20).slice(0, 8);
    expect(share(first)).toBeGreaterThan(0.2);
    expect(share(first)).toBeLessThan(0.8);
  });

  it("lets a little of the library in while there's little history, and hardly any later", () => {
    expect(share(rowFor(4, 0))).toBeLessThan(0.85);
    expect(share(rowFor(4, 0))).toBeGreaterThan(0.4);
    expect(share(rowFor(40, 0))).toBeGreaterThan(0.9);
  });

  it("still only closes up after a dismissal when one kind is nearly used up", () => {
    const varied = (type: EngineItem["type"], i: number) =>
      item({
        type,
        genres: [["Crime", "Drama"], ["Crime", "Comedy"], ["Drama"], ["Horror", "Crime"]][i % 4],
        communityRating: 5 + (i % 9) / 2,
        year: 1970 + (i % 6) * 10,
      });
    const few = [...Array.from({ length: 120 }, (_, i) => varied("Movie", i)), ...Array.from({ length: 3 }, (_, i) => varied("Series", i))];
    const seen = Array.from({ length: 30 }, (_, i) => ({ ...watched(varied("Series", i)), episodes: 12 }));
    const row = (dismissed: string[], now: number) =>
      recommend({
        library: few,
        history: seen,
        personHits: new Map(),
        feedback: { dismissed: Object.fromEntries(dismissed.map((id) => [id, now])), impressions: {} },
        now,
      }).recommended.map((s) => s.item.id);
    // Whether it could go wrong depends on the day's order, so on several days.
    for (let day = 0; day < 12; day++) {
      const now = NOW + day * DAY;
      const before = row([], now);
      for (const gone of [before.slice(1, 2), before.slice(4, 9)])
        expect(row(gone, now).slice(0, 20 - gone.length)).toEqual(before.filter((id) => !gone.includes(id)));
    }
  });

  it("fills up with the other kind when one runs out", () => {
    const row = recommend({
      library: [...films.slice(0, 2), ...shows],
      history: [watched(films[5]), watched(films[6])],
      personHits: new Map(),
      feedback: noFeedback(),
      now: NOW,
    }).recommended;
    expect(row).toHaveLength(20);
    expect(row.filter((s) => s.item.type === "Movie")).toHaveLength(2);
  });
});

describe("the same row all day", () => {
  const morning = new Date(2026, 10, 1, 8).getTime();
  const evening = new Date(2026, 10, 1, 23, 30).getTime();
  // Some added lately and some watched in the last few days: what counts by the hour, if anything does.
  const library = Array.from({ length: 160 }, (_, i) =>
    item({
      type: i % 5 < 3 ? "Movie" : "Series",
      genres: [i % 2 ? "Drama" : "Crime", i % 3 ? "Thriller" : "Mystery"],
      tags: [`t${i % 7}`, `u${i % 5}`],
      dateAdded: morning - (i % 4 ? 200 : i % 29) * DAY,
    }),
  );
  const history = library.slice(0, 6).map((i, at) => ({ ...watched(i), lastPlayed: morning - at * DAY }));
  const rows = (feedback: Feedback, now: number) => recommend({ library: library.slice(6), history, personHits: new Map(), feedback, now });
  const ids = (list: { item: EngineItem }[]) => list.map((s) => s.item.id);
  const row = (feedback: Feedback, now: number) => ids(rows(feedback, now).recommended);

  it("stays put once it has been seen, and when a title on it was opened", () => {
    const feedback = noFeedback();
    // All of them in order, so the ones being worn out stay in view.
    const order = (now: number) =>
      ids(recommend({ library: library.slice(6), history, personHits: new Map(), feedback, now, limits: { recommended: 160 } }).recommended);
    const show = (id: string, at: number) => (feedback.impressions[id] = noteShown(feedback.impressions[id], at));
    const fresh = order(morning);
    const first = fresh.slice(0, 8);
    for (const id of first) for (const days of [4, 3, 2, 1]) show(id, morning - days * DAY);
    const worn = order(morning);
    expect(worn).not.toEqual(fresh);
    first.forEach((id) => show(id, morning + 60_000));
    expect(order(evening)).toEqual(worn);
    feedback.impressions[first[3]] = noteOpened(feedback.impressions[first[3]], morning + 120_000);
    expect(order(evening)).toEqual(worn);
  });

  it("closes up when some are dismissed, and every row is otherwise as it was", () => {
    const before = rows(noFeedback(), morning);
    const turnedDown = [0, 2, 3, 11].map((i) => before.recommended[i].item.id).concat(before.discover[1].item.id, before.sections[0].items[1].item.id);
    const after = rows({ dismissed: Object.fromEntries(turnedDown.map((id) => [id, morning])), impressions: {} }, evening);
    const kept = (list: { item: EngineItem }[]) => ids(list).filter((id) => !turnedDown.includes(id));
    expect(after.recommended).toHaveLength(20);
    expect(ids(after.recommended).slice(0, 16)).toEqual(kept(before.recommended));
    expect(after.recommended.slice(0, 16).map((s) => s.reason)).toEqual(before.recommended.filter((s) => !turnedDown.includes(s.item.id)).map((s) => s.reason));
    expect(before.sections.length).toBeGreaterThan(0);
    expect(after.sections.map((s) => [s.id, ids(s.items)])).toEqual(before.sections.map((s) => [s.id, kept(s.items)]));
    // Less any that moved up to the first row.
    expect(ids(after.discover)).toEqual(kept(before.discover).filter((id) => !ids(after.recommended).includes(id)));
  });

  it("learns from them the next day", () => {
    const before = row(noFeedback(), morning);
    const dismissed = Object.fromEntries(before.slice(0, 5).map((id) => [id, morning]));
    const tomorrow = rows({ dismissed, impressions: {} }, evening + DAY);
    expect(tomorrow.profile.negativeTags.size + tomorrow.profile.negativeGenres.size).toBeGreaterThan(0);
    expect(ids(tomorrow.recommended).some((id) => id in dismissed)).toBe(false);
  });
});

describe("likeness in the rows", () => {
  // The same to every other measure: only what they're tagged with differs.
  const seed = item({ name: "Seed", genres: ["Drama"], tags: ["heist", "vault", "getaway"] });
  const other = item({ genres: ["Drama"], tags: ["farm", "horse"] });
  const very = item({ genres: ["Drama"], tags: ["heist", "vault", "getaway"] });
  const partly = item({ genres: ["Drama"], tags: ["heist", "vault", "train"] });
  const little = item({ genres: ["Drama"], tags: ["heist", "island"] });
  const less = item({ genres: ["Drama"], tags: ["vault", "farm", "horse", "train", "island"] });
  const lots = Array.from({ length: 60 }, (_, i) => item({ genres: ["Drama"], tags: [["train", "island", "farm", "horse"][i % 4], `x${i % 11}`] }));
  const library = [seed, other, less, little, partly, very, ...lots].map((i) => (i === seed || i === other ? { ...i, user: { ...i.user, played: true } } : i));
  const run = (weights = {}, over: Partial<Parameters<typeof recommend>[0]> = {}) =>
    recommend({
      library,
      history: [watched(seed, 1, 4), watched(other, 300)],
      personHits: new Map(),
      feedback: noFeedback(),
      now: NOW,
      weights: { ...DEFAULT_WEIGHTS, tags: 0, rotation: 0, diversity: 0, ...weights },
      ...over,
    });

  it("lifts what's like the titles you watched, and says which", () => {
    const { recommended } = run();
    expect(recommended.slice(0, 2).map((s) => s.item.id)).toEqual([very.id, partly.id]);
    expect(recommended[0].reason.text).toBe("Because you watched Seed");
    expect(recommended[0].score).toBeGreaterThan(run({ similar: 0 }).recommended.find((s) => s.item.id === very.id)!.score + 0.1);
  });

  it("goes by each title you watched, not only the one that says most", () => {
    const alike = item({ genres: ["Drama"], tags: ["orchard", "tractor"] });
    const orchard = item({
      name: "Orchard",
      genres: ["Drama"],
      tags: ["orchard", "tractor"],
      user: { played: true, playCount: 1, progress: 0, favorite: false },
    });
    const { recommended } = run({}, { library: [...library, alike, orchard], history: [watched(seed, 1, 4), watched(orchard, 20)] });
    expect(recommended.find((s) => s.item.id === alike.id)!.reason.text).toBe("Because you watched Orchard");
  });

  it("puts one close match before being a little like everything", () => {
    const seeds = Array.from({ length: 10 }, () => item({ genres: ["Drama"] }));
    const [close, vague] = [item({ genres: ["Drama"] }), item({ genres: ["Drama"] })];
    const signals = noSignals();
    signals.similarHits.set(close.id, [{ seedId: seeds[0].id, value: 0.9 }]);
    signals.similarHits.set(
      vague.id,
      seeds.map((s) => ({ seedId: s.id, value: 0.3 })),
    );
    const profile = buildProfile(
      seeds.map((s) => watched(s)),
      libraryStats([close, vague]),
      noFeedback(),
      NOW,
    );
    const ranked = scoreCandidates([vague, close], { profile, signals, feedback: noFeedback(), weights: { ...DEFAULT_WEIGHTS, rotation: 0 }, now: NOW });
    expect(ranked.map((s) => s.item.id)).toEqual([close.id, vague.id]);
  });

  it("orders the row about a title by likeness to it", () => {
    // Even with the least like it scoring best for other reasons.
    const boosted = library.map((i) => (i.id === little.id ? { ...i, communityRating: 9.5, dateAdded: NOW } : i));
    const { sections } = run({ similar: 0, quality: 0.5 }, { library: boosted, limits: { recommended: 0 } });
    const ids = sections.find((s) => s.id === `seed:${seed.id}`)!.items.map((s) => s.item.id);
    expect(ids.slice(0, 3)).toEqual([very.id, partly.id, little.id]);
  });
});

describe("film series in the rows", () => {
  const part = (n: number, over: Partial<EngineItem> = {}) =>
    item({ name: `Part ${n}`, genres: ["Crime"], collection: "c", film: `f${n}`, year: 2000 + n, ...over });
  const history = [watched(item({ genres: ["Crime"] })), watched(item({ genres: ["Crime"] }))];
  const rows = (library: EngineItem[], feedback = noFeedback(), now = NOW) =>
    recommend({ library, history, personHits: new Map(), feedback, now, limits: { recommended: 60 } }); // room for all

  it("only offer the film to watch next, in every row", () => {
    const parts = [part(1, { communityRating: 5 }), part(2), part(3, { communityRating: 9 })];
    const library = [
      ...parts,
      ...Array.from({ length: 50 }, (_, i) => item({ genres: ["Crime"], communityRating: 4 + (i % 5), type: i % 3 ? "Movie" : "Series" })),
    ];
    const shown = (r: ReturnType<typeof rows>) =>
      [...r.recommended, ...r.discover, ...r.sections.flatMap((s) => s.items)].map((s) => s.item.id).filter((id) => parts.some((p) => p.id === id));
    expect([...new Set(shown(rows(library)))]).toEqual([parts[0].id]);
    parts[0].user.played = true;
    const after = rows(library);
    expect([...new Set(shown(after))]).toEqual([parts[1].id]);
    expect(after.recommended.find((s) => s.item.id === parts[1].id)!.reason.text).toBe("Next after Part 1");
  });

  it("make way like any other when they keep being shown", () => {
    const parts = [part(1), part(2), part(3)];
    const alone = item({ genres: ["Crime"] });
    const library = [...parts, alone, ...Array.from({ length: 30 }, () => item({ genres: ["Crime"], communityRating: 6.5 }))];
    const feedback = noFeedback();
    for (let d = 9; d >= 1; d--) for (const id of [parts[0].id, alone.id]) feedback.impressions[id] = noteShown(feedback.impressions[id], NOW - d * DAY);
    const dropped = (id: string) => {
      const score = (f: Feedback) => {
        const profile = buildProfile(history, libraryStats(library), f, NOW);
        return scoreCandidates(library, { profile, signals: noSignals(), feedback: f, now: NOW }).find((s) => s.item.id === id)!.score;
      };
      return score(noFeedback()) - score(feedback);
    };
    expect(dropped(alone.id)).toBeGreaterThan(0.1);
    expect(dropped(parts[0].id)).toBeCloseTo(dropped(alone.id), 5);
  });
});
