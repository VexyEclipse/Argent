import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { BaseItem, UserItemData } from "@/api/types";
import { markFavourite, markWatched, type Mark } from "./watched";

/**
 * Optimistic favourite / watched toggles that keep every cached copy in sync. A failure puts
 * the button back and says so. `copies`: the same film's other ids, marked watched with it.
 */
export function useItemActions(item: BaseItem | undefined, copies: string[] = []) {
  const qc = useQueryClient();

  const patch = (data: Partial<UserItemData>) => {
    if (!item) return;
    qc.setQueryData<BaseItem>(["item", item.Id], (old) => (old ? { ...old, UserData: { ...old.UserData, ...data } } : old));
  };

  const favourite = useMutation({
    mutationFn: (value: boolean) => markFavourite(qc, item!, value),
    onMutate: (value) => patch({ IsFavorite: value }),
    onError: (_e, value) => patch({ IsFavorite: !value }),
  });

  const played = useMutation({
    mutationFn: (value: boolean) =>
      // A whole show is a lot to lose to a slip: it can be undone.
      markWatched(qc, { ids: [item!.Id, ...copies], value, ...(item!.Type === "Series" ? { folders: [item!.Id], what: item!.Name } : {}) }),
    onMutate: (value) => {
      const was = item?.UserData;
      patch({ Played: value, PlaybackPositionTicks: value ? 0 : was?.PlaybackPositionTicks });
      return was;
    },
    onError: (_e, value, was) => patch({ Played: !value, PlaybackPositionTicks: was?.PlaybackPositionTicks }),
  });

  return {
    isFavorite: Boolean(item?.UserData?.IsFavorite),
    isPlayed: Boolean(item?.UserData?.Played),
    toggleFavorite: () => item && favourite.mutate(!item.UserData?.IsFavorite),
    togglePlayed: () => item && played.mutate(!item.UserData?.Played),
  };
}

/**
 * Watched state for many items: a whole season (Jellyfin marks its episodes), or a
 * list of episodes ("everything before this one").
 */
export function useBulkPlayed() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (mark: Mark) => markWatched(qc, mark) });
}
