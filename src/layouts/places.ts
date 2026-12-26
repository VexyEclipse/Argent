// Where you were on each page you've visited, so Back puts you there again: how far down
// the page was, how far along each of its rows, and which link you had opened. Kept by
// history entry (two visits to one page are two places), for this tab only.

import { useEffect, useState } from "react";
import { useLocation, useNavigationType } from "react-router";

export interface Place {
  path: string;
  y: number;
  rows: Record<string, number>;
  /** The link focus was on when you left. */
  link?: string;
}

const KEY = "argent.places";
const LIMIT = 60;
/** How long a page still loading is given to grow tall enough. */
const GIVE_UP_MS = 4000;

let places: Map<string, Place> | null = null;

function all(): Map<string, Place> {
  if (places) return places;
  try {
    places = new Map(JSON.parse(sessionStorage.getItem(KEY) || "[]"));
  } catch {
    places = new Map();
  }
  // Reloading the page (or an update) keeps them.
  window.addEventListener("pagehide", () => {
    try {
      sessionStorage.setItem(KEY, JSON.stringify([...places!]));
    } catch {
      /* ignore */
    }
  });
  return places;
}

export function notePlace(key: string, path: string, patch: Partial<Omit<Place, "path">>) {
  const map = all();
  const old = map.get(key);
  const kept = old?.path === path ? old : { path, y: 0, rows: {} };
  map.delete(key); // the latest goes last, so the oldest is dropped first
  map.set(key, { ...kept, ...patch });
  if (map.size > LIMIT) map.delete(map.keys().next().value!);
}

/** The place kept for a history entry, unless it was another page's (every tab starts with the same key). */
export function placeOf(key: string, path: string): Place | undefined {
  const place = all().get(key);
  return place?.path === path ? place : undefined;
}

/** For a row of cards: where it was when you left, if you've come back, and a way to note where it is. */
export function useRowPlace(name: string): { from: number; note: (left: number) => void } {
  const { key, pathname } = useLocation();
  const back = useNavigationType() === "POP";
  // As the row arrives; later changes to it are the viewer's own.
  const [from] = useState(() => (back ? (placeOf(key, pathname)?.rows[name] ?? 0) : 0));
  return { from, note: (left) => notePlace(key, pathname, { rows: { ...placeOf(key, pathname)?.rows, [name]: left } }) };
}

/**
 * Scrolls the page to `y`. A page still filling in may not be tall enough yet: it's tried
 * again as it grows, until it gets there, you scroll yourself, or it takes too long.
 * Returns a way to call it off, after which `onDone` isn't called.
 */
export function scrollPageTo(y: number, onDone: () => void): () => void {
  const reached = () => {
    window.scrollTo({ top: y, behavior: "instant" });
    return Math.abs(window.scrollY - y) < 2;
  };
  if (reached() || y === 0) {
    onDone();
    return () => {};
  }
  const stopOn = ["wheel", "touchstart", "pointerdown", "keydown"] as const;
  const cancel = () => {
    grown.disconnect();
    window.clearTimeout(limit);
    for (const type of stopOn) window.removeEventListener(type, stop);
  };
  const stop = () => {
    cancel();
    onDone();
  };
  const grown = new ResizeObserver(() => {
    if (reached()) stop();
  });
  grown.observe(document.body);
  const limit = window.setTimeout(stop, GIVE_UP_MS);
  for (const type of stopOn) window.addEventListener(type, stop, { passive: true });
  return cancel;
}

/** The link to `href` nearest the middle of the screen: the same title can be in several rows. */
export function linkOnScreen(root: HTMLElement | null, href: string): HTMLElement | null {
  const middle = window.innerHeight / 2;
  let best: HTMLElement | null = null;
  let distance = Infinity;
  for (const a of root?.querySelectorAll<HTMLElement>(`a[href="${CSS.escape(href)}"]`) ?? []) {
    const r = a.getBoundingClientRect();
    if (!r.width || r.bottom < 0 || r.top > window.innerHeight || r.right < 0 || r.left > window.innerWidth) continue;
    const off = Math.abs((r.top + r.bottom) / 2 - middle);
    if (off < distance) [best, distance] = [a, off];
  }
  return best;
}

/** The browser's own idea of where to scroll on Back comes before the page is there. */
export function useOwnScrollRestoration() {
  useEffect(() => {
    const before = history.scrollRestoration;
    history.scrollRestoration = "manual";
    return () => {
      history.scrollRestoration = before;
    };
  }, []);
}
