// Engine-facing data model. Decoupled from the Jellyfin DTOs so the scoring can be
// developed and tested on its own (see engine.test.ts).

export type EngineItemType = "Movie" | "Series";
export type PersonRole = "Actor" | "Director" | "Writer";

export interface EnginePerson {
  id: string;
  name: string;
  role: PersonRole;
  /** Billing order for actors (0 = lead). */
  order: number;
}

export interface EngineUserData {
  played: boolean;
  playCount: number;
  /** ms since epoch */
  lastPlayed?: number;
  /** 0–1 position within a partially watched movie */
  progress: number;
  favorite: boolean;
  likes?: boolean | null;
  /** 0–10 user rating when the server has one */
  rating?: number;
}

export interface EngineItem {
  id: string;
  type: EngineItemType;
  name: string;
  genres: string[];
  tags: string[];
  studios: string[];
  /** Only populated for history items and person-index hits; may be empty. */
  people: EnginePerson[];
  year?: number;
  /** ms since epoch */
  released?: number;
  /** The film series it belongs to (TheMovieDb's collection id). */
  collection?: string;
  /** The film itself: its theatrical and extended cuts share it. */
  film?: string;
  communityRating?: number;
  criticRating?: number;
  officialRating?: string;
  runtimeMinutes?: number;
  /** ms since epoch */
  dateAdded?: number;
  user: EngineUserData;
  /** Series only: episodes watched / total. */
  episodesWatched?: number;
  episodesTotal?: number;
}

/** One title the user engaged with, plus how strongly. */
export interface HistorySignal {
  item: EngineItem;
  /** 0–1 portion finished (movie progress, or share of a series' episodes). */
  completion: number;
  plays: number;
  lastPlayed?: number;
  /** Series only: number of distinct episodes watched. */
  episodes?: number;
  /** Partially watched and abandoned long ago (see input.ts). */
  abandoned?: boolean;
}

/** How often a pick has been on screen (see impressions.ts). */
export interface Impression {
  /** Days it was shown. */
  count: number;
  /** ms, last shown */
  last: number;
  /** The two above as they were before the last day it was shown. */
  before?: { count: number; last: number };
  /** ms, last opened from the row */
  openedAt?: number;
  /** ms, last opened on an earlier day than that */
  openedBefore?: number;
  /** Until 0.8.43: opened at some point. */
  clicked?: boolean;
}

export interface Feedback {
  /** itemId -> ms dismissed ("not interested") */
  dismissed: Record<string, number>;
  impressions: Record<string, Impression>;
}

export interface Weights {
  genre: number;
  people: number;
  similar: number;
  tags: number;
  studio: number;
  era: number;
  quality: number;
  runtime: number;
  type: number;
  freshness: number;
  /** Penalty per showing once it has been up a few days (decays over a week). */
  impressionPenalty: number;
  /** Penalty for sharing what you keep turning down. */
  negative: number;
  /** MMR diversity trade-off, 0 = pure relevance. */
  diversity: number;
  /** Daily jitter amplitude so ordering rotates without becoming random. */
  rotation: number;
}

export type Strength = "strong" | "good" | "exploratory";

export type ReasonKind = "series" | "similar" | "person" | "genre" | "tag" | "era" | "quality" | "studio" | "new" | "explore";

export interface Reason {
  kind: ReasonKind;
  text: string;
}

export interface ScoredItem {
  item: EngineItem;
  score: number;
  strength: Strength;
  components: Record<keyof Omit<Weights, "impressionPenalty" | "negative" | "diversity" | "rotation">, number>;
  reason: Reason;
  /** All applicable reasons, most specific first (reason === reasons[0]). */
  reasons: Reason[];
}

/** What ties a candidate to particular titles and people, beyond its own metadata. */
export interface Signals {
  /** candidateId -> person ids from the user's top people who appear in it */
  personHits: Map<string, string[]>;
  /** candidateId -> the watched titles it's like, and how much (0–1) */
  similarHits: Map<string, { seedId: string; value: number }[]>;
}
