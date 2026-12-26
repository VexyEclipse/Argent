import { useEffect, useSyncExternalStore, type RefObject } from "react";
import { showToast } from "@/components/Toast";

/** Pause at a time, or stop when what's playing ends. */
export type SleepTimer = { at: number } | "end" | null;

export const SLEEP_MINUTES = [15, 30, 45, 60, 90];
const WARN_MS = 60_000;

// Kept outside the player, which starts afresh for each episode. It ends with the player
// (see PlayerPage), and isn't saved: a timer from last night shouldn't pause tonight's film.
let timer: SleepTimer = null;
const listeners = new Set<() => void>();

export function setSleepTimer(next: SleepTimer) {
  timer = next;
  listeners.forEach((fn) => fn());
}

export const sleepIn = (minutes: number, now = Date.now()): SleepTimer => ({ at: now + minutes * 60_000 });

export function useSleepTimer(): SleepTimer {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    () => timer,
  );
}

/** "23 min left", for the menu. */
export function sleepLabel(t: SleepTimer, now = Date.now()): string {
  if (!t) return "Off";
  if (t === "end") return "At the end";
  return `${Math.max(1, Math.ceil((t.at - now) / 60_000))} min left`;
}

/** Pauses the video when the time comes, and says so a minute before. */
export function useSleep(video: RefObject<HTMLVideoElement | null>): SleepTimer {
  const t = useSleepTimer();
  const at = t && t !== "end" ? t.at : null;
  useEffect(() => {
    if (at === null) return;
    const left = at - Date.now();
    const more = { label: "15 more minutes", run: () => setSleepTimer({ at: Math.max(at, Date.now()) + 15 * 60_000 }) };
    const warn = left > WARN_MS ? window.setTimeout(() => !video.current?.paused && showToast("Pausing in a minute", more), left - WARN_MS) : 0;
    const pause = window.setTimeout(
      () => {
        setSleepTimer(null);
        if (video.current?.paused) return;
        video.current?.pause();
        showToast("Paused by the sleep timer");
      },
      Math.max(0, left),
    );
    return () => {
      window.clearTimeout(warn);
      window.clearTimeout(pause);
    };
  }, [at, video]);
  return t;
}
