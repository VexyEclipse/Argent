import { useCallback, useRef, useState } from "react";

/** Half the card, for a second: a glance while scrolling past doesn't count. */
const VISIBLE = 0.5;
const LOOK_MS = 1000;

/**
 * Tells `onSeen` which cards have really been on screen. Put the ref it returns on each
 * card's element, with the card's id in `data-seen`. Each card is reported once a `day`,
 * also while it stays on screen for several.
 */
export function useSeen(onSeen: (ids: string[]) => void, day: number) {
  const latest = useRef(onSeen);
  latest.current = onSeen;
  const [watch] = useState(() => {
    let observer: IntersectionObserver | undefined;
    const timers = new Map<Element, number>();
    // The cards of a row come into view together: reported together too.
    let seen: string[] = [];
    let report = 0;

    const stop = (card: Element) => {
      window.clearTimeout(timers.get(card));
      timers.delete(card);
    };
    const look = (card: HTMLElement) => {
      timers.delete(card);
      observer?.unobserve(card);
      seen.push(card.dataset.seen!);
      window.clearTimeout(report);
      report = window.setTimeout(() => {
        latest.current(seen);
        seen = [];
      }, 100);
    };
    return (card: HTMLElement | null) => {
      if (!card || typeof IntersectionObserver === "undefined") return;
      observer ??= new IntersectionObserver(
        (entries) => {
          for (const { target, intersectionRatio } of entries) {
            stop(target);
            if (intersectionRatio >= VISIBLE) timers.set(target, window.setTimeout(look, LOOK_MS, target));
          }
        },
        { threshold: VISIBLE },
      );
      observer.observe(card);
      return () => {
        stop(card);
        observer?.unobserve(card);
      };
    };
  });
  // A new ref each day, so React hands every card over again.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useCallback((card: HTMLElement | null) => watch(card), [watch, day]);
}
