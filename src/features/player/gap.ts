import type { BaseItem } from "@/api/types";
export function episodeGap(item: BaseItem, next?: BaseItem | null) {
  if (
    !next ||
    item.Type !== "Episode" ||
    !item.SeriesId ||
    item.SeriesId !== next.SeriesId ||
    item.ParentIndexNumber !== next.ParentIndexNumber ||
    item.ParentIndexNumber === 0
  )
    return;
  const end = item.IndexNumberEnd ?? item.IndexNumber;
  const nextNumber = next.IndexNumber;
  if (end === undefined || nextNumber === undefined || nextNumber <= end + 1) return;
  return "Check E" + String(end + 1).padStart(2, "0") + (nextNumber > end + 2 ? "–E" + (nextNumber - 1) : "") + " before continuing";
}
