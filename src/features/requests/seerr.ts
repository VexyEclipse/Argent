// What Argent asks Jellyseerr: who you are there, how a title stands, and to get it.

import { client, quickConnectEnabled } from "@/api/jellyfin";
import type { User } from "@/api/types";
import type { TrendEntry } from "@/features/trending/logic";
import { isSameUser, parseSearch, parseTitle, pickHit, searchNames, type SeerrTitle } from "./logic";
import { callSeerr, SeerrError, type SeerrTarget } from "./transport";

export interface SeerrUser {
  id: number;
  displayName?: string;
  jellyfinUserId?: string;
  jellyfinUsername?: string;
}

/** Answers without a sign-in, so it tells whether an address is Jellyseerr's. */
export const seerrVersion = async (t: SeerrTarget): Promise<string> => {
  const status = await callSeerr<{ version?: unknown }>(t, "/status");
  if (typeof status?.version !== "string") throw new SeerrError(0, "That address isn't Jellyseerr.");
  return status.version;
};

/** Your account there, or null when you're not signed in (or someone else is). */
export async function seerrMe(t: SeerrTarget, user: User): Promise<SeerrUser | null> {
  try {
    const me = await callSeerr<SeerrUser>(t, "/auth/me");
    return me && isSameUser(me, user) ? me : null;
  } catch (e) {
    if (e instanceof SeerrError && (e.status === 401 || e.status === 403)) return null;
    throw e;
  }
}

/** Thrown when Jellyseerr can only be signed in to with a password. */
export class NeedsPassword extends Error {}

/**
 * Signs in to Jellyseerr with Jellyfin's Quick Connect: Jellyseerr asks for a code and the
 * Jellyfin session Argent already has approves it, so nobody types a password.
 */
export async function connectSeerr(t: SeerrTarget): Promise<void> {
  const c = client();
  if (!(await quickConnectEnabled(c).catch(() => false))) throw new NeedsPassword();
  let started: { code?: string; secret?: string };
  try {
    started = await callSeerr(t, "/auth/jellyfin/quickconnect/initiate", { method: "POST", body: {} });
  } catch (e) {
    // Versions before Quick Connect don't have the page.
    if (e instanceof SeerrError && e.status !== 0) throw new NeedsPassword();
    throw e;
  }
  const { code, secret } = started ?? {};
  if (!code || !secret) throw new NeedsPassword();
  await c.request("/QuickConnect/Authorize", { method: "POST", query: { code, userId: c.userId } });
  await callSeerr(t, `/auth/jellyfin/quickconnect/check?secret=${encodeURIComponent(secret)}`);
  await callSeerr(t, "/auth/jellyfin/quickconnect/authenticate", { method: "POST", body: { secret } });
}

export async function connectWithPassword(t: SeerrTarget, username: string, password: string): Promise<void> {
  try {
    await callSeerr(t, "/auth/jellyfin", { method: "POST", body: { username, password } });
  } catch (e) {
    throw e instanceof SeerrError && e.status === 401 ? new SeerrError(401, "That password wasn't accepted. Check it and try again.") : e;
  }
}

export const disconnectSeerr = (t: SeerrTarget) => callSeerr<void>(t, "/auth/logout", { method: "POST", body: {} });

const getTitle = async (t: SeerrTarget, kind: "movie" | "tv", id: number | string) => parseTitle(await callSeerr(t, `/${kind}/${id}`), kind);

/** A trending title in Jellyseerr, or null when it can't be told which one it is. */
export async function findTitle(t: SeerrTarget, entry: TrendEntry): Promise<SeerrTitle | null> {
  if (entry.ids.tmdb) return getTitle(t, entry.format === "movie" ? "movie" : "tv", entry.ids.tmdb);
  // AniList doesn't give TheMovieDb's id, which is what Jellyseerr goes by.
  for (const name of searchNames(entry)) {
    // Jellyseerr turns away "+" and unencoded punctuation in a search.
    const query = encodeURIComponent(name).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
    const hit = pickHit(entry, parseSearch(await callSeerr(t, `/search?query=${query}&page=1`)));
    if (hit) return getTitle(t, hit.kind, hit.id);
  }
  return null;
}

/** Asks for it. True when it goes ahead at once, false when someone has to approve it first. */
export async function requestTitle(t: SeerrTarget, title: SeerrTitle, seasons: number[]): Promise<boolean> {
  const made = await callSeerr<{ status?: number }>(t, "/request", {
    method: "POST",
    body: { mediaType: title.kind, mediaId: title.id, ...(title.kind === "tv" && { seasons: seasons.length ? seasons : "all" }) },
  });
  return made?.status !== 1;
}
