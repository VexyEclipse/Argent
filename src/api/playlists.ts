// Playlists: reading one in order, and changing what's in it. Anyone can make playlists;
// the server decides who may change each one.

import { CARD_FIELDS, client } from "./jellyfin";
import { deleteItem } from "./manage";
import type { BaseItem, ItemsResult } from "./types";

function uid(): string {
  const id = client().userId;
  if (!id) throw new Error("No signed-in user");
  return id;
}

/** A playlist's videos, in its own order. */
export const getPlaylistItems = (id: string): Promise<BaseItem[]> =>
  client()
    .request<ItemsResult>(`/Playlists/${id}/Items`, { query: { userId: uid(), fields: CARD_FIELDS, enableUserData: true, enableImages: true } })
    .then((r) => r.Items.filter((i) => i.MediaType !== "Audio"));

/** How an entry is named when it's moved or taken out. */
export const entryId = (item: BaseItem) => item.PlaylistItemId ?? item.Id;

export const removeFromPlaylist = (id: string, entries: string[]) =>
  client().request<void>(`/Playlists/${id}/Items`, { method: "DELETE", query: { entryIds: entries } });

export const movePlaylistItem = (id: string, entry: string, index: number) =>
  client().request<void>(`/Playlists/${id}/Items/${entry}/Move/${index}`, { method: "POST" });

export const renamePlaylist = (id: string, name: string) => client().request<void>(`/Playlists/${id}`, { method: "POST", body: { Name: name } });

/** Removes the playlist itself. What's in it stays in the library. */
export const deletePlaylist = deleteItem;

/** Whether you may change it: you made it, or it's shared with you to edit. */
export const canEditPlaylist = (id: string): Promise<boolean> =>
  client()
    .request<{ CanEdit?: boolean }>(`/Playlists/${id}/Users/${uid()}`)
    .then((r) => r?.CanEdit !== false)
    .catch((e: { status?: number }) => e?.status !== 403 && e?.status !== 404);
