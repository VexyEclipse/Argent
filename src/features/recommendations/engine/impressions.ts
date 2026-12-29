// What being shown a pick, and passing on it, does to its place. Everything here counts by
// whole days and only takes effect the next day, so a row never moves while it's in use.

import type { Impression } from "./types";

const DAY = 86_400_000;

/** Which day it is where the viewer is. The day's order changes at their midnight. */
export function dayOf(ms: number): number {
  return Math.floor((ms - new Date(ms).getTimezoneOffset() * 60_000) / DAY);
}

/** The last moment of that day: scoring as of then gives the same answer all day long. */
export function endOfDay(ms: number): number {
  const d = new Date(ms);
  d.setHours(23, 59, 59, 999);
  return d.getTime();
}

/** Days a pick can be on screen before it starts to make way. */
const FREE_DAYS = 2;
/** Opening a title keeps it in place this long; after that it was considered and passed over. */
const OPENED_DAYS = 3;

/** The card was on screen. Counted once a day. */
export function noteShown(was: Impression | undefined, now: number): Impression {
  const cur = upgrade(was);
  if (cur && dayOf(cur.last) === dayOf(now)) return cur;
  return { ...cur, count: (cur?.count ?? 0) + 1, last: now, before: cur && { count: cur.count, last: cur.last } };
}

/** The title was opened from the card. */
export function noteOpened(was: Impression | undefined, now: number): Impression {
  const cur = upgrade(was) ?? { count: 0, last: now };
  const again = cur.openedAt !== undefined && dayOf(cur.openedAt) < dayOf(now);
  return { ...cur, openedAt: now, openedBefore: again ? cur.openedAt : cur.openedBefore };
}

/** Before 0.8.44 an open was a flag that never wore off. It counts from when the card was last seen. */
function upgrade(imp: Impression | undefined): Impression | undefined {
  if (!imp?.clicked) return imp;
  const { clicked: _, ...rest } = imp;
  return { ...rest, openedAt: rest.openedAt ?? rest.last };
}

/** How worn out a pick is, in showings: 0 while it's fresh, fading over a week once it's no longer shown. */
export function fatigue(imp: Impression | undefined, now: number): number {
  const cur = upgrade(imp);
  const today = dayOf(now);
  // As things stood this morning.
  const shown = cur && dayOf(cur.last) >= today ? cur.before : cur;
  if (!cur || !shown) return 0;
  const opened = cur.openedAt !== undefined && dayOf(cur.openedAt) < today ? cur.openedAt : cur.openedBefore;
  if (opened !== undefined && today - dayOf(opened) <= OPENED_DAYS) return 0;
  return Math.min(Math.max(0, shown.count - FREE_DAYS), 6) * Math.exp(-Math.max(0, today - dayOf(shown.last)) / 7);
}
