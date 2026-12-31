import type { JellyfinClient } from "./client";

let lifetime = new AbortController();
export const accountLifetime = () => lifetime.signal;

let active: JellyfinClient | null = null;
export function activateClient(c: JellyfinClient | null) {
  if (active !== c) {
    lifetime.abort();
    lifetime = new AbortController();
  }
  active = c;
}
export function client() {
  if (!active) throw new Error("Jellyfin client is not initialised");
  return active;
}
