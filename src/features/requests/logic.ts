// Asking Jellyseerr (now also called Seerr) for titles the library doesn't have: reading
// its answers and finding a trending title in it. No network, no DOM.

import { baseTitle, normaliseTitle } from "@/api/titles";
import type { TrendEntry } from "@/features/trending/logic";

/** Jellyseerr's MediaStatus. */
const PENDING = 2;
const PROCESSING = 3;
const PARTIAL = 4;
const AVAILABLE = 5;
const BLOCKED = 6;
/** Its RequestStatus: declined, failed and completed requests don't stand in the way of a new one. */
const ACTIVE_REQUESTS = new Set([1, 2]);

export type Standing = "open" | "pending" | "processing" | "partial" | "available" | "blocked";

export interface SeerrSeason {
  number: number;
  name: string;
  episodes: number;
  standing: Standing;
}

export interface SeerrTitle {
  kind: "movie" | "tv";
  id: number;
  title: string;
  year?: number;
  standing: Standing;
  /** Series: its seasons, without specials. */
  seasons: SeerrSeason[];
}

export interface SearchHit {
  kind: "movie" | "tv";
  id: number;
  title: string;
  original?: string;
  year?: number;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null;
const list = (v: unknown): Obj[] => (Array.isArray(v) ? v.filter(isObj) : []);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const yearIn = (v: unknown) => {
  const year = Number(String(v ?? "").slice(0, 4));
  return year > 1800 ? year : undefined;
};

export function standingOf(status: unknown): Standing {
  if (status === PENDING) return "pending";
  if (status === PROCESSING) return "processing";
  if (status === PARTIAL) return "partial";
  if (status === AVAILABLE) return "available";
  if (status === BLOCKED) return "blocked";
  return "open";
}

/** A film's or series' page in Jellyseerr, with what has been asked for already. */
export function parseTitle(json: unknown, kind: "movie" | "tv"): SeerrTitle | null {
  if (!isObj(json) || num(json.id) === undefined) return null;
  const info = isObj(json.mediaInfo) ? json.mediaInfo : {};
  const known = new Map(list(info.seasons).map((s) => [num(s.seasonNumber), standingOf(s.status)]));
  // A season someone asked for says so on the request before Jellyseerr marks the season itself.
  for (const request of list(info.requests)) {
    if (!ACTIVE_REQUESTS.has(num(request.status) ?? 0)) continue;
    for (const s of list(request.seasons)) {
      const n = num(s.seasonNumber);
      if ((known.get(n) ?? "open") === "open") known.set(n, request.status === 1 ? "pending" : "processing");
    }
  }
  return {
    kind,
    id: num(json.id)!,
    title: str(json.title) ?? str(json.name) ?? "",
    year: yearIn(json.releaseDate ?? json.firstAirDate),
    standing: standingOf(info.status),
    seasons:
      kind === "movie"
        ? []
        : list(json.seasons)
            .filter((s) => (num(s.seasonNumber) ?? 0) > 0)
            .map((s) => {
              const number = num(s.seasonNumber)!;
              return { number, name: str(s.name) ?? `Season ${number}`, episodes: num(s.episodeCount) ?? 0, standing: known.get(number) ?? "open" };
            }),
  };
}

export function parseSearch(json: unknown): SearchHit[] {
  return list(isObj(json) ? json.results : undefined).flatMap((r) => {
    const kind = r.mediaType === "movie" || r.mediaType === "tv" ? r.mediaType : null;
    const id = num(r.id);
    const title = str(r.title) ?? str(r.name);
    if (!kind || id === undefined || !title) return [];
    return [{ kind, id, title, original: str(r.originalTitle) ?? str(r.originalName), year: yearIn(r.releaseDate ?? r.firstAirDate) }];
  });
}

export const openSeasons = (title: SeerrTitle) => title.seasons.filter((s) => s.standing === "open");

/** Whether there is something left to ask for. */
export function canRequest(title: SeerrTitle): boolean {
  if (title.standing === "blocked") return false;
  if (title.kind === "tv" && title.seasons.length) return openSeasons(title).length > 0;
  return title.standing === "open";
}

/** Where a title stands, for someone who can't ask for it (again). */
export function describeStanding(standing: Standing): string {
  switch (standing) {
    case "pending":
      return "Requested, waiting for approval";
    case "processing":
      return "Requested, on its way";
    case "partial":
      return "Partly in the library";
    case "available":
      return "Jellyseerr says it's in the library";
    case "blocked":
      return "Blocked in Jellyseerr";
    default:
      return "";
  }
}

/** The seasons already asked for: "Season 2 requested, waiting for approval". Empty when there are none. */
export function describeAsked(title: SeerrTitle): string {
  const asked = title.seasons.filter((s) => s.standing === "pending" || s.standing === "processing");
  if (!asked.length) return "";
  const numbers = new Intl.ListFormat("en", { type: "conjunction" }).format(asked.map((s) => String(s.number)));
  const first = asked[0].standing;
  const where = !asked.every((s) => s.standing === first) ? "" : first === "pending" ? ", waiting for approval" : ", on the way";
  return `${asked.length === 1 ? "Season" : "Seasons"} ${numbers} requested${where}`;
}

/** Which season a title says it is: "Season 3", "2nd Season", "Part 2". AniList has each as its own entry. */
export function seasonInTitle(title: string): number | undefined {
  const m = /\bseason\s+(\d{1,2})\b|\b(\d{1,2})(?:st|nd|rd|th)\s+season\b/i.exec(title);
  const n = Number(m?.[1] ?? m?.[2]);
  return n > 0 ? n : undefined;
}

/** What to look a title up by in Jellyseerr: its own name, then the work's without "Season 2". */
export function searchNames(entry: Pick<TrendEntry, "title" | "titles">): string[] {
  return [...new Set([entry.title, baseTitle(entry.title), ...entry.titles.slice(0, 2).map(baseTitle)].map((t) => t.trim()).filter(Boolean))].slice(0, 3);
}

/**
 * The search result that is this title. Names have to agree. The year decides between
 * namesakes, except for a later season, which first aired years after its series did.
 */
export function pickHit(entry: Pick<TrendEntry, "title" | "titles" | "year" | "format">, hits: SearchHit[]): SearchHit | null {
  const kind = entry.format === "movie" ? "movie" : "tv";
  const own = [entry.title, ...entry.titles];
  const names = new Set([...own.map(normaliseTitle), ...own.map((t) => normaliseTitle(baseTitle(t)))].filter(Boolean));
  const named = hits.filter((h) => h.kind === kind && [h.title, h.original].some((t) => t && names.has(normaliseTitle(t))));
  if (!named.length) return null;
  const apart = (h: SearchHit) => (h.year && entry.year ? Math.abs(h.year - entry.year) : 0);
  const best = [...named].sort((a, b) => apart(a) - apart(b))[0];
  const laterSeason = kind === "tv" && own.some((t) => (seasonInTitle(t) ?? 1) > 1 || normaliseTitle(baseTitle(t)) !== normaliseTitle(t));
  return apart(best) <= 1 || laterSeason ? best : null;
}

/** An address as typed, as Jellyseerr's: with http:// when nothing was said, without a page or a slash at the end. */
export function seerrAddress(input: string): string | null {
  const typed = input.trim();
  if (!typed) return null;
  try {
    const url = new URL(/^[a-z]+:\/\//i.test(typed) ? typed : `http://${typed}`);
    if (!/^https?:$/.test(url.protocol) || url.username || url.password) return null;
    return `${url.origin}${url.pathname}`.replace(/\/(?:login|setup|requests|settings|discover)?\/*$/i, "").replace(/\/+$/, "");
  } catch {
    return null;
  }
}

/** Its page in Jellyseerr, for when Argent can't ask by itself. */
export function seerrPage(address: string, entry: Pick<TrendEntry, "title" | "ids" | "format">): string {
  if (entry.ids.tmdb) return `${address}/${entry.format === "movie" ? "movie" : "tv"}/${encodeURIComponent(entry.ids.tmdb)}`;
  return `${address}/search?query=${encodeURIComponent(baseTitle(entry.title))}`;
}

/** What went wrong, in words. Jellyseerr's own message says which limit or rule it was. */
export function seerrProblem(status: number, body: string): string {
  let message = "";
  try {
    const json: unknown = JSON.parse(body);
    if (isObj(json)) message = str(json.message) ?? "";
  } catch {
    /* not JSON */
  }
  if (/csrf/i.test(`${message} ${body.slice(0, 200)}`)) return "Jellyseerr refused it: its CSRF protection is on, which keeps other apps out.";
  if (/quota/i.test(message)) return "You've used up your requests for now.";
  if (status === 409) return "It has been requested already.";
  if (status === 401) return "You're not signed in to Jellyseerr.";
  if (status === 403) return message && message !== "Forbidden" ? message : "Your Jellyseerr account isn't allowed to do that.";
  if (status === 404) return "Jellyseerr doesn't know it.";
  // From a web server passing requests on to it.
  if (status >= 502 && status <= 504) return "Jellyseerr didn't answer. Check that it's running.";
  return message || `Jellyseerr had a problem (${status}).`;
}

const plainId = (id: unknown) =>
  String(id ?? "")
    .replace(/-/g, "")
    .toLowerCase();

/** Whether a Jellyseerr sign-in is this Jellyfin user's. A browser keeps one, whoever uses Argent in it. */
export function isSameUser(me: { jellyfinUserId?: unknown; jellyfinUsername?: unknown }, user: { Id: string; Name: string }): boolean {
  if (me.jellyfinUserId) return plainId(me.jellyfinUserId) === plainId(user.Id);
  return !me.jellyfinUsername || String(me.jellyfinUsername).toLowerCase() === user.Name.toLowerCase();
}
