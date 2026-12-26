// Going through every show's episodes takes a request a show, so it runs when asked and
// its result is kept on this device until the next time.

import { useCallback, useEffect, useRef, useState } from "react";
import { getEpisodes } from "@/api/jellyfin";
import type { BaseItem } from "@/api/types";
import { checkShow, type ShowReport } from "./problems";

const KEY = "argent.episodeCheck";
/** Shows asked about at once: enough to be quick, few enough for a small server. */
const AT_ONCE = 3;

interface Saved {
  at: number;
  checked: number;
  failed: number;
  shows: ShowReport[];
}

function read(userId: string): Saved | null {
  try {
    const saved = JSON.parse(localStorage.getItem(`${KEY}.${userId}`) || "null") as Saved | null;
    return saved && Array.isArray(saved.shows) ? saved : null;
  } catch {
    return null;
  }
}

function write(userId: string, saved: Saved) {
  try {
    localStorage.setItem(`${KEY}.${userId}`, JSON.stringify(saved));
  } catch {
    /* too long to keep: it stays on screen until you leave */
  }
}

const byName = (a: ShowReport, b: ShowReport) => a.name.localeCompare(b.name);

export function useEpisodeCheck(userId: string) {
  const [result, setResult] = useState(() => read(userId));
  const [done, setDone] = useState<number | null>(null);
  const stop = useRef(false);
  useEffect(() => {
    // React runs this twice in development: leaving, not mounting, is what stops a check.
    stop.current = false;
    return () => {
      stop.current = true;
    };
  }, []);

  const keep = useCallback(
    (next: Saved) => {
      write(userId, next);
      setResult(next);
    },
    [userId],
  );

  const run = useCallback(
    async (shows: BaseItem[]) => {
      stop.current = false;
      setDone(0);
      const found: ShowReport[] = [];
      const queue = [...shows];
      let failed = 0;
      let count = 0;
      const worker = async () => {
        for (let show = queue.shift(); show && !stop.current; show = queue.shift()) {
          try {
            const report = checkShow(show, (await getEpisodes(show.Id)).Items);
            if (report) found.push(report);
          } catch {
            failed++;
          }
          count++;
          if (!stop.current) setDone(count);
        }
      };
      await Promise.all(Array.from({ length: AT_ONCE }, worker));
      if (!stop.current) keep({ at: Date.now(), checked: shows.length, failed, shows: found.sort(byName) });
      setDone(null);
    },
    [keep],
  );

  /** One show again, after something in it was changed. */
  const recheck = useCallback(
    async (show: Pick<BaseItem, "Id" | "Name">) => {
      try {
        const report = checkShow(show, (await getEpisodes(show.Id)).Items);
        setResult((old) => {
          if (!old) return old;
          const next = { ...old, shows: [...old.shows.filter((s) => s.id !== show.Id), ...(report ? [report] : [])].sort(byName) };
          write(userId, next);
          return next;
        });
      } catch {
        /* the list stays as it was */
      }
    },
    [userId],
  );

  return { result, done, run, recheck, cancel: () => (stop.current = true) };
}
