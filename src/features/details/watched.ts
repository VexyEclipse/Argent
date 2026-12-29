// Marking things watched. A whole season or show can be put back: Jellyfin forgets resume
// points and play counts when it marks an episode, so what each one was is noted first.

import type { QueryClient } from "@tanstack/react-query";
import { plainError } from "@/api/errors";
import { getItems, setFavorite, setPlayed, updateUserData } from "@/api/jellyfin";
import type { BaseItem, UserItemData } from "@/api/types";
import { showToast } from "@/components/Toast";

/** Everything on screen that shows what's been watched. */
const SHOWS_WATCHED = [
  ["item"],
  ["episodes"],
  ["seasons"],
  ["nextup"],
  ["home"],
  ["browse"],
  ["collection"],
  ["search"],
  ["watchlist"],
  ["person-works"],
  ["similar"],
  ["watch-data"],
  ["rec", "history"],
];

export const refreshWatched = (qc: QueryClient) =>
  SHOWS_WATCHED.forEach(async (queryKey) => {
    // Your history takes a while the first time. Asked for before the change, its answer would
    // be out of date, and invalidating alone waits for that one instead of asking again.
    if (queryKey[0] === "rec") await qc.cancelQueries({ queryKey, predicate: (q) => q.state.data === undefined });
    qc.invalidateQueries({ queryKey });
  });

/** Runs `work` over the items, a few requests at a time. */
async function inParallel<T>(items: T[], work: (item: T) => Promise<unknown>) {
  const queue = [...items];
  const worker = async () => {
    for (let next = queue.shift(); next !== undefined; next = queue.shift()) await work(next);
  };
  await Promise.all(Array.from({ length: Math.min(4, queue.length) }, worker));
}

type State = Pick<BaseItem, "Id"> & { UserData?: UserItemData };

/** Whether marking it would lose something: it was the other way, or left part-way. */
const changes = (i: State, value: boolean) => Boolean(i.UserData?.Played) !== value || (i.UserData?.PlaybackPositionTicks ?? 0) > 0;

/**
 * What puts each item back after all of them were marked `value`: whether to clear it to
 * unwatched first, and the state it had. Ones the marking didn't change are left out.
 */
export function undoSteps(before: State[], value: boolean): { id: string; clear: boolean; data?: Parameters<typeof updateUserData>[1] }[] {
  return before
    .filter((i) => changes(i, value))
    .map(({ Id, UserData: was = {} }) => {
      const had = Boolean(was.Played || was.PlaybackPositionTicks || was.PlayCount);
      return {
        id: Id,
        clear: value && !was.Played,
        data: had
          ? {
              Played: Boolean(was.Played),
              PlaybackPositionTicks: was.PlaybackPositionTicks ?? 0,
              PlayCount: was.PlayCount ?? 0,
              LastPlayedDate: was.LastPlayedDate,
            }
          : undefined,
      };
    });
}

const undo = (before: State[], value: boolean) =>
  inParallel(undoSteps(before, value), async (step) => {
    if (step.clear) await setPlayed(step.id, false);
    if (step.data) await updateUserData(step.id, step.data);
  });

/** Every episode file under a show or season, with what you've watched of it. */
const episodesUnder = (id: string) =>
  getItems({ parentId: id, includeItemTypes: ["Episode"], recursive: true, fields: [], enableTotalRecordCount: false }).then((r) => r.Items);

export interface Mark {
  ids: string[];
  value: boolean;
  /** Shows and seasons among them: their episodes are noted first, for Undo. */
  folders?: string[];
  /** Named in the message ("Season 2"). Without it, only a failure is mentioned. */
  what?: string;
}

/** Marks items watched or unwatched and says so, with a way back. Rejects if the server couldn't be reached. */
export async function markWatched(qc: QueryClient, mark: Mark): Promise<void> {
  const { ids, value, folders = [], what } = mark;
  try {
    const before = folders.length
      ? await Promise.all(folders.map(episodesUnder))
          .then((lists) => lists.flat())
          .catch(() => null)
      : null;
    await inParallel(ids, (id) => setPlayed(id, value));
    if (!what) return;
    const changed = before?.some((i) => changes(i, value));
    showToast(
      `Marked ${what} ${value ? "watched" : "unwatched"}`,
      changed
        ? {
            label: "Undo",
            run: () => {
              undo(before!, value)
                .catch(() => showToast("Couldn't reach the server, so some episodes weren't put back."))
                .finally(() => refreshWatched(qc));
            },
          }
        : undefined,
    );
  } catch (error) {
    showToast(`Couldn't mark ${what ?? "that"} ${value ? "watched" : "unwatched"}. ${plainError(error)}`, {
      label: "Try again",
      run: () => void markWatched(qc, mark).catch(() => {}),
    });
    throw error;
  } finally {
    refreshWatched(qc);
  }
}

/** Adds to your favourites or takes away; a failure is said out loud. */
export async function markFavourite(qc: QueryClient, item: Pick<BaseItem, "Id" | "Name">, value: boolean): Promise<void> {
  try {
    await setFavorite(item.Id, value);
  } catch (error) {
    showToast(`Couldn't ${value ? `add ${item.Name} to` : `remove ${item.Name} from`} your favourites. ${plainError(error)}`, {
      label: "Try again",
      run: () => void markFavourite(qc, item, value).catch(() => {}),
    });
    throw error;
  } finally {
    refreshWatched(qc);
  }
}
