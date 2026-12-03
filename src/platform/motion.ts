// Less motion: asked for by the device (its "reduce motion" setting) or in Argent's own
// settings (Profile → Settings → Display → Reduce animations). Styles follow both, through
// the duration tokens (tokens.css) and the "less motion" rules beside what they quieten;
// this is for motion that's driven from code.

const KEY = "argent.reduceMotion";

/** Whether the device itself asks for less motion. */
export const systemReducesMotion = (): boolean => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

/** Argent's own setting, on this device. */
export function readReduceMotion(): boolean {
  try {
    return localStorage.getItem(KEY) === "true";
  } catch {
    return false;
  }
}

/** Marks the page with the setting, which is what the styles and prefersReducedMotion read. */
export function applyReduceMotion(on = readReduceMotion()) {
  if (on) document.documentElement.dataset.motion = "reduce";
  else delete document.documentElement.dataset.motion;
}

export function saveReduceMotion(on: boolean) {
  try {
    if (on) localStorage.setItem(KEY, "true");
    else localStorage.removeItem(KEY);
  } catch {
    // Private mode: it holds until the app is closed.
  }
  applyReduceMotion(on);
}

/** Whether less motion has been asked for, either way. Read it when needed: it can change while the app is open. */
export const prefersReducedMotion = (): boolean => document.documentElement.dataset.motion === "reduce" || systemReducesMotion();

/** For scrollTo, scrollBy and scrollIntoView: a glide, or a jump when less motion is wanted. */
export const scrollBehavior = (): ScrollBehavior => (prefersReducedMotion() ? "auto" : "smooth");

/**
 * Whether one page can dissolve into the next: the browser has view transitions, motion
 * isn't reduced, and somebody is looking.
 */
export const canDissolve = (): boolean => typeof document.startViewTransition === "function" && !prefersReducedMotion() && document.visibilityState === "visible";

/** A token from tokens.css as it stands now: the durations are 0ms when less motion is wanted. */
const token = (name: string): string => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

/**
 * Fades an element in over --dur, for an entrance that has no mount to hang a CSS animation
 * on (a page arriving in the shell). Opacity alone: a transform here would move everything
 * fixed inside it. Returns nothing when there is no motion to play.
 */
export function fadeIn(el: HTMLElement | null): Animation | undefined {
  const duration = parseFloat(token("--dur"));
  if (!el?.animate || !duration) return undefined;
  return el.animate([{ opacity: 0 }, { opacity: 1 }], { duration, easing: token("--ease-out") || "ease-out" });
}
