import { createContext, useEffect, useState, type ReactNode } from "react";
import { prefersReducedMotion } from "@/platform/motion";

/** How long something closing stays on screen to play its exit: --dur-fast in tokens.css. */
const EXIT_MS = 140;

// Portalled dialogs inherit the exit state even outside the original DOM tree.
export const LeavingContext = createContext(false);

/**
 * Keeps the last value for a moment after it goes away, so whatever showed it can play an
 * exit before it's removed. `leaving` is true for that moment. With reduced motion there
 * is no exit to play, and it goes at once.
 */
export function useLingering<T>(value: T | null | undefined | false): { shown: T | null; leaving: boolean } {
  const [kept, setKept] = useState<T | null>(value || null);
  if (value && kept !== value) setKept(value);
  useEffect(() => {
    if (value || kept === null) return;
    if (prefersReducedMotion()) {
      setKept(null);
      return;
    }
    const t = window.setTimeout(() => setKept(null), EXIT_MS);
    return () => window.clearTimeout(t);
  }, [value, kept]);
  return { shown: value || kept, leaving: !value && kept !== null };
}

/**
 * Shows what `children` returns while `when` holds, and for a moment after: a menu, dialog,
 * sheet or toast inside fades out rather than vanishing (the exits are in components.css,
 * under "Leaving").
 */
export function Lingers<T>({ when, children }: { when: T | null | undefined | false; children: (value: T) => ReactNode }) {
  const { shown, leaving } = useLingering(when);
  if (shown === null) return null;
  return (
    <div className="lingers" data-leaving={leaving || undefined}>
      <LeavingContext.Provider value={leaving}>{children(shown)}</LeavingContext.Provider>
    </div>
  );
}
