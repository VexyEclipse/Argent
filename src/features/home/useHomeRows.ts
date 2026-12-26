import { useMemo } from "react";
import { createSyncedMap } from "@/api/syncedMap";
import { useAuth } from "@/auth/AuthProvider";
import { useSetTrendingPref, useTrendingPrefs } from "@/features/trending/store";
import { DEFAULT_ORDER, fullOrder, hiddenRows, isUsual, rearrange, type HomeLayout, type HomeRowId } from "./rowOrder";

const KEY = "rows";
const layouts = createSyncedMap<HomeLayout>({
  prefsId: "argent-home-rows",
  field: "layout",
  storageKey: "argent.homeRows",
  stamp: (layout) => layout?.at ?? 0,
});

/** Home's rows as this account arranged them, and ways to change that. */
export function useHomeRows() {
  const { user } = useAuth();
  const userId = user?.Id ?? "";
  const saved = layouts.use()[KEY];
  const { order, hidden } = useMemo(() => ({ order: fullOrder(saved?.order), hidden: hiddenRows(saved?.hidden) }), [saved]);
  // Top 10 had its own switch first (Settings → Top 10). There is still only the one.
  const topTen = useTrendingPrefs().home;
  const setTrending = useSetTrendingPref();

  const save = (next: { order?: HomeRowId[]; hidden?: Set<HomeRowId> }) => {
    if (userId) layouts.set(userId, KEY, { order: next.order ?? order, hidden: [...(next.hidden ?? hidden)], at: Date.now() });
  };
  const isShown = (id: HomeRowId) => (id === "top-ten" ? topTen : !hidden.has(id));

  return {
    order,
    isShown,
    /** Nothing has been moved or hidden. */
    usual: isUsual(order, hidden) && topTen,
    setShown: (id: HomeRowId, shown: boolean) => {
      if (id === "top-ten") return setTrending("home", shown);
      const next = new Set(hidden);
      if (shown) next.delete(id);
      else next.add(id);
      save({ hidden: next });
    },
    /** The rows on screen in their new order. */
    setOrder: (listed: HomeRowId[]) => save({ order: rearrange(order, listed) }),
    reset: () => {
      save({ order: [...DEFAULT_ORDER], hidden: new Set() });
      if (!topTen) setTrending("home", true);
    },
  };
}
