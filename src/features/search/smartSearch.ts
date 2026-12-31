// Runs a Smart Search against the server: names become people or studios, the rest
// becomes a library query, and what the server can't filter on (running time, several
// genres at once, anime or not) is filtered here.

import { CARD_FIELDS, client, getItems, getPersons, type ItemQuery } from "@/api/jellyfin";
import type { IndexEntry } from "@/api/libraryIndex";
import type { BaseItem, ItemsResult } from "@/api/types";
import { fuzzyFind, titleScore } from "./fuzzy";
import type { VaultEntry } from "@/features/vault/logic";
import { statusOf } from "@/features/vault/logic";
import { collectTracks } from "./tracks";
import type { SmartQuery } from "./smart";

const TICKS_PER_MINUTE = 600_000_000;
const MAX_RESULTS = 120;

export interface SmartNotes {
  /** Who "with …" turned out to be; null when nobody in the library is called that. */
  person?: string | null;
  maker?: { name: string; as: "studio" | "person" } | null;
  /** The title "like …" was taken to mean; null when it isn't in the library. */
  like?: string | null;
  /** The title words matched despite a typo. */
  fuzzy?: boolean;
  partial?: boolean;
}

export interface SmartResult {
  items: BaseItem[];
  notes: SmartNotes;
}

interface Named {
  Id: string;
  Name: string;
}

/** The closest name, if it's close enough to be who was meant. */
function closest<T extends Named>(name: string, list: T[]): T | null {
  let best: { item: T; score: number } | null = null;
  for (const item of list) {
    const score = titleScore(name, item.Name);
    if (score >= 0.75 && (!best || score > best.score)) best = { item, score };
  }
  return best?.item ?? null;
}

const findPerson = (name: string, signal?: AbortSignal) =>
  getPersons(name, 10, signal)
    .then((r) => closest(name, r.Items))
    .catch(() => null);

const findStudio = (name: string, signal?: AbortSignal) =>
  client()
    .request<ItemsResult>("/Studios", { query: { userId: client().userId, searchTerm: name, limit: 10 }, signal })
    .then((r) => closest(name, r.Items))
    .catch(() => null);

const exact = (a: string, b?: Named | null) => Boolean(b) && titleScore(a, b!.Name) === 1;

function sortFor(q: SmartQuery): Pick<ItemQuery, "sortBy" | "sortOrder"> {
  switch (q.sort) {
    case "rating":
      return { sortBy: ["CommunityRating", "SortName"], sortOrder: "Descending" };
    case "newest":
      return { sortBy: ["PremiereDate", "ProductionYear", "SortName"], sortOrder: "Descending" };
    case "oldest":
      return { sortBy: ["PremiereDate", "ProductionYear", "SortName"], sortOrder: "Ascending" };
    case "random":
      return { sortBy: ["Random"] };
    case "shortest":
      return { sortBy: ["Runtime", "SortName"], sortOrder: "Ascending" };
    default:
      // A title search keeps the server's best-match order; a browse leads with the best.
      return q.text ? {} : { sortBy: ["CommunityRating", "SortName"], sortOrder: "Descending" };
  }
}

/** What the server can't filter: running time, all the genres asked for, anime or not. */
const languages: Record<string, string[]> = {
  english: ["eng", "en"],
  japanese: ["ja", "jpn"],
  swedish: ["swe", "sv"],
  german: ["deu", "ger", "de"],
  spanish: ["spa", "es"],
  french: ["fra", "fre", "fr"],
  korean: ["kor", "ko"],
  chinese: ["chi", "zho", "zh"],
};
function keep(q: SmartQuery, isAnime: (i: BaseItem) => boolean, ctx: Context) {
  const anime = q.kinds.includes("Anime");
  const types = q.kinds.filter((k) => k !== "Anime");
  return (i: BaseItem) => {
    const v = ctx.inventory?.get(i.Id);
    const score = ctx.scores?.[i.Id]?.stars ?? i.UserData?.Rating;
    if (q.myRating !== undefined && (!score || score < q.myRating)) return false;
    if (q.unrated && score) return false;
    if (q.unstarted && (v?.watched || i.UserData?.Played || i.UserData?.PlayCount || i.UserData?.PlaybackPositionTicks || i.UserData?.LastPlayedDate))
      return false;
    if (q.complete && (!v?.episodes || !v.inventory || statusOf(v) !== "library")) return false;
    if (q.minEpisodes && (v?.episodes ?? i.RecursiveItemCount ?? 0) < q.minEpisodes) return false;
    if (q.dormant) {
      const t = v?.last?.at || Date.parse(i.UserData?.LastPlayedDate ?? "");
      if (!t || i.UserData?.Played || t > Date.now() - q.dormant * 30.44 * 86400000) return false;
    }
    if (q.theme && ![...(i.Genres ?? []), ...(i.Tags ?? [])].some((g) => g.toLowerCase() === q.theme)) return false;
    for (const [type, lang] of [
      ["Audio", q.audio],
      ["Subtitle", q.subtitle],
    ]) {
      if (!lang) continue;
      const codes = [lang, ...(languages[lang] ?? [])];
      const streams = ctx.tracks?.get(i.Id) ?? i.MediaStreams ?? i.MediaSources?.flatMap((s) => s.MediaStreams) ?? [];
      if (!streams.some((s) => s.Type === type && codes.includes(s.Language?.toLowerCase() ?? ""))) return false;
    }
    if (anime && (!isAnime(i) || (types.length && !types.includes(i.Type as "Movie" | "Series")))) return false;
    // Series means the other TV libraries, as everywhere else in Argent; Movies means all films.
    if (!anime && types.length && (!types.includes(i.Type as "Movie" | "Series") || (i.Type === "Series" && isAnime(i)))) return false;
    if (q.genres.length && !q.genres.every((group) => group.some((g) => i.Genres?.includes(g) || i.Tags?.some((t) => t.toLowerCase() === g.toLowerCase()))))
      return false;
    const minutes = i.RunTimeTicks ? i.RunTimeTicks / TICKS_PER_MINUTE : undefined;
    if (q.maxMinutes && (!minutes || minutes > q.maxMinutes)) return false;
    if (q.minMinutes && (!minutes || minutes < q.minMinutes)) return false;
    if (q.years) {
      const year = i.ProductionYear;
      if (!year || year < q.years.from || year > q.years.to) return false;
    }
    if (q.minRating && (i.CommunityRating ?? 0) < q.minRating) return false;
    if (q.played !== undefined && Boolean(i.UserData?.Played) !== q.played) return false;
    if (q.favorite && !i.UserData?.IsFavorite) return false;
    return true;
  };
}

interface Context {
  index?: IndexEntry[];
  scores?: Record<string, { stars: number }>;
  inventory?: Map<string, VaultEntry>;
  tracks?: Map<string, { Type: string; Language?: string }[]>;
  animeIds: Set<string> | null;
  /** The titles most like one that pass, closest first. */
  similar: (id: string, limit: number, keep: (item: BaseItem) => boolean) => Promise<BaseItem[]>;
}

export async function runSmartQuery(q: SmartQuery, ctx: Context, signal?: AbortSignal): Promise<SmartResult> {
  const notes: SmartNotes = {};
  // Without an anime library, anime is whatever the server calls Anime or Animation.
  const animeIds = q.animeLibraries?.length
    ? new Set(ctx.index?.filter((e) => e.animeLibraries?.some((id) => q.animeLibraries!.includes(id))).map((e) => e.id))
    : ctx.animeIds;
  const isAnime = (i: BaseItem) => (animeIds ? animeIds.has(i.Id) : Boolean(i.Genres?.some((g) => /^(anime|animation)$/i.test(g))));
  if ((q.audio || q.subtitle) && !ctx.tracks) {
    ctx = { ...ctx, tracks: await collectTracks(signal) };
  }
  const filter = keep(q, isAnime, ctx);

  // "like Interstellar": what's most like it, narrowed by the rest.
  if (q.like) {
    const target = ctx.index ? fuzzyFind(q.like, ctx.index, { limit: 1, min: 0.7 })[0]?.entry : undefined;
    notes.like = target?.name ?? null;
    if (!target) return { items: [], notes };
    // Watched or a favourite is up to the server: the library to pick from may be older than that.
    const fits = keep({ ...q, played: undefined, favorite: undefined }, isAnime, ctx);
    // One kind at a time: asked for both, Jellyfin takes every show for unwatched. Asked for
    // shows alone it gives those with any episode watched, so their own flag has the last word.
    const ask = async (query: ItemQuery) => {
      const kinds = ["Movie", "Series"].map((type) =>
        getItems({ includeItemTypes: [type], recursive: true, enableImageTypes: [], enableTotalRecordCount: false, ...query }, signal),
      );
      return (await Promise.all(kinds)).flatMap((r) => r.Items);
    };
    const [watched, favourites] = await Promise.all([
      q.played === undefined ? null : ask({ isPlayed: true }).then((items) => new Set(items.filter((i) => i.UserData?.Played).map((i) => i.Id))),
      q.favorite ? ask({ isFavorite: true }).then((items) => new Set(items.map((i) => i.Id))) : null,
    ]);
    const mine = (id: string) => (!watched || watched.has(id) === q.played) && (!favourites || favourites.has(id));
    return { items: await ctx.similar(target.id, 80, (i) => fits(i) && mine(i.Id)), notes };
  }

  const extraText: string[] = [];
  const [person, makerPerson, makerStudio] = await Promise.all([
    q.person ? findPerson(q.person, signal) : null,
    q.maker ? findPerson(q.maker, signal) : null,
    q.maker ? findStudio(q.maker, signal) : null,
  ]);
  const personIds: string[] = [];
  const studioIds: string[] = [];
  if (q.person) {
    notes.person = person?.Name ?? null;
    if (person) personIds.push(person.Id);
    else extraText.push(q.person);
  }
  if (q.maker) {
    const studioFirst = exact(q.maker, makerStudio) || (!exact(q.maker, makerPerson) && makerStudio);
    if (studioFirst && makerStudio) {
      studioIds.push(makerStudio.Id);
      notes.maker = { name: makerStudio.Name, as: "studio" };
    } else if (makerPerson) {
      personIds.push(makerPerson.Id);
      notes.maker = { name: makerPerson.Name, as: "person" };
    } else {
      notes.maker = null;
      extraText.push(q.maker);
    }
  }

  const types = q.kinds.length === 0 || q.kinds.includes("Anime") ? ["Movie", "Series"] : q.kinds.filter((k) => k !== "Anime");
  const span = q.years ? q.years.to - q.years.from + 1 : 0;
  const text = [q.text, ...extraText].filter(Boolean).join(" ");
  const base: ItemQuery = {
    includeItemTypes: types,
    recursive: true,
    fields: [...CARD_FIELDS, "Tags", "RecursiveItemCount", ...(!ctx.tracks && (q.subtitle || q.audio) ? ["MediaStreams"] : [])],
    enableTotalRecordCount: true,
    limit: 300,
    genres:
      q.genres.length && !q.genres.some((g) => g.some((v) => /isekai|reincarnation|progression/i.test(v)))
        ? [...new Set(q.genres.flat())].join("|")
        : undefined,
    years: q.years && span <= 40 ? Array.from({ length: span }, (_, i) => q.years!.from + i).join(",") : undefined,
    minPremiereDate: q.years && span > 40 ? `${q.years.from}-01-01T00:00:00Z` : undefined,
    maxPremiereDate: q.years && span > 40 && q.years.to < 2100 ? `${q.years.to}-12-31T23:59:59Z` : undefined,
    minCommunityRating: q.minRating,
    isPlayed: q.played,
    isFavorite: q.favorite || undefined,
    personIds: personIds.length ? personIds : undefined,
    studioIds: studioIds.length ? studioIds.join(",") : undefined,
    ...sortFor(q),
  };

  let items: BaseItem[] = [];
  const seen = new Set<string>();
  for (let startIndex = 0; ; ) {
    signal?.throwIfAborted();
    const page = await getItems({ ...base, searchTerm: text || undefined, startIndex }, signal);
    const before = seen.size;
    for (const i of page.Items) {
      if (seen.has(i.Id)) continue;
      seen.add(i.Id);
      if (filter(i)) items.push(i);
    }
    startIndex += page.Items.length;
    const more = page.TotalRecordCount > 0 ? startIndex < page.TotalRecordCount : page.Items.length === base.limit;
    if (!more || items.length >= MAX_RESULTS || before === seen.size || q.sort === "random") {
      if (more || items.length > MAX_RESULTS) notes.partial = true;
      break;
    }
  }
  // Nothing by those words: try the titles they're closest to ("batmn" → Batman).
  if (!items.length && q.text && ctx.index) {
    const near = fuzzyFind(q.text, ctx.index, { limit: 60, min: 0.7 }).map((r) => r.entry.id);
    if (near.length) {
      items = (await getItems({ ...base, ids: near }, signal)).Items.filter(filter);
      notes.fuzzy = items.length > 0;
    }
  }
  return { items: items.slice(0, MAX_RESULTS), notes };
}
