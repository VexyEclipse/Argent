import { useLayoutEffect, useRef, type RefObject } from "react";
import { prefersReducedMotion } from "@/platform/motion";
import { usePlatform } from "@/platform/platform";

// A row's entrance, the first time it is on screen (the look is in components.css, under
// "Arriving"). Rows that arrive together come in one after another; a row further down
// the page waits for the viewer to reach it.

/** Rows that have had their entrance: coming back to a page doesn't play it again. */
const revealed = new Set<string>();
/** Rows held back until they are on screen, and the name each is remembered by. */
const waiting = new Map<Element, string>();

/** Between rows that arrive together, and the most steps a row waits behind the first. */
const STAGGER_MS = 70;
const MAX_STEPS = 4;

let observer: IntersectionObserver | undefined;

function watcher(): IntersectionObserver {
  observer ??= new IntersectionObserver(
    (entries) => {
      let step = 0;
      for (const entry of [...entries].sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)) {
        const el = entry.target as HTMLElement;
        // Already scrolled past (the page opened further down): it is simply there.
        const passed = !entry.isIntersecting && entry.boundingClientRect.bottom <= 0;
        if (!entry.isIntersecting && !passed) continue;
        observer?.unobserve(el);
        const name = waiting.get(el);
        waiting.delete(el);
        if (name) revealed.add(name);
        if (passed) {
          delete el.dataset.reveal;
          continue;
        }
        el.style.setProperty("--reveal-delay", `${Math.min(step++, MAX_STEPS) * STAGGER_MS}ms`);
        el.dataset.reveal = "in";
      }
    },
    // A little way in, so the entrance isn't spent at the very edge of the screen.
    { rootMargin: "0px 0px -6% 0px" },
  );
  return observer;
}

/**
 * Gives a row its entrance. Not on TV (the remote brings rows up one press at a time, and
 * the box has no frames to spare), not when less motion is wanted, and not while nobody is
 * looking: in those cases the row is never hidden.
 */
export function useReveal(ref: RefObject<HTMLElement | null>, name: string) {
  const platform = usePlatform();
  // The name the row arrived with: a title that changes later is still the same row.
  const first = useRef(name);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || platform === "tv" || prefersReducedMotion() || document.visibilityState !== "visible") return;
    const key = `${window.location.pathname}|${first.current}`;
    if (revealed.has(key)) return;
    el.dataset.reveal = "wait";
    waiting.set(el, key);
    const io = watcher();
    io.observe(el);
    const settled = (e: AnimationEvent) => {
      if (e.target !== el) return;
      delete el.dataset.reveal;
      el.style.removeProperty("--reveal-delay");
    };
    el.addEventListener("animationend", settled);
    return () => {
      io.unobserve(el);
      waiting.delete(el);
      el.removeEventListener("animationend", settled);
      delete el.dataset.reveal;
      el.style.removeProperty("--reveal-delay");
    };
  }, [ref, platform]);
}
