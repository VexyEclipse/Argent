// Which rows Home shows and in what order. No DOM, no network.

/** Home's rows in their usual order. */
export const HOME_ROWS = [
  { id: "continue", label: "Continue Watching", hint: "What you left part-way, then your next episodes" },
  { id: "watchlist", label: "Your Watchlist", hint: "What you've saved and haven't finished" },
  { id: "recommended", label: "Recommended For You", hint: "Picked from what you watch and rate" },
  { id: "recent", label: "Recently Added", hint: "The newest movies and series" },
  { id: "top-ten", label: "Top 10", hint: "This week's trending titles" },
  { id: "coming-up", label: "Coming Up", hint: "New episodes and seasons of shows you follow" },
  { id: "personal-1", label: "Picks from your history, 1", hint: "Changes with what you watch" },
  { id: "anime", label: "Your Anime", hint: "From your anime library" },
  { id: "series", label: "Your Series", hint: "From your TV libraries" },
  { id: "movies", label: "Your Movies", hint: "From your movie libraries" },
  { id: "personal-2", label: "Picks from your history, 2", hint: "Changes with what you watch" },
  { id: "collections", label: "Collections", hint: "Movies that belong together" },
  { id: "discover", label: "Discover", hint: "Titles you may have overlooked" },
  { id: "personal-3", label: "Picks from your history, 3", hint: "Changes with what you watch" },
  { id: "genres", label: "Browse by Genre", hint: "The genres you watch most" },
] as const;

export type HomeRowId = (typeof HOME_ROWS)[number]["id"];

export const DEFAULT_ORDER: readonly HomeRowId[] = HOME_ROWS.map((r) => r.id);

/** What's saved. `at` is when, so the newest change wins between devices. */
export interface HomeLayout {
  order: string[];
  hidden: string[];
  at: number;
}

const known = (id: string): id is HomeRowId => (DEFAULT_ORDER as readonly string[]).includes(id);
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

/**
 * Every row in the saved order. A row the saved order has never heard of (new since it was
 * saved) goes after the row it usually follows.
 */
export function fullOrder(saved: unknown): HomeRowId[] {
  const order = [...new Set(strings(saved).filter(known))];
  DEFAULT_ORDER.forEach((id, i) => {
    if (order.includes(id)) return;
    let at = 0;
    for (let before = i - 1; before >= 0; before--) {
      const place = order.indexOf(DEFAULT_ORDER[before]);
      if (place < 0) continue;
      at = place + 1;
      break;
    }
    order.splice(at, 0, id);
  });
  return order;
}

export const hiddenRows = (saved: unknown): Set<HomeRowId> => new Set(strings(saved).filter(known));

/** The whole order after the listed rows were rearranged. Rows that weren't listed stay where they are. */
export function rearrange(full: HomeRowId[], listed: HomeRowId[]): HomeRowId[] {
  const moving = new Set(listed);
  const next = listed.filter((id) => full.includes(id));
  let i = 0;
  return full.map((id) => (moving.has(id) ? next[i++] : id));
}

export const isUsual = (order: HomeRowId[], hidden: Set<HomeRowId>) => !hidden.size && order.every((id, i) => id === DEFAULT_ORDER[i]);
