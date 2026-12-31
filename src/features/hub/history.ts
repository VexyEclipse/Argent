import { useEffect, useRef } from "react";
import { useAuth } from "@/auth/AuthProvider";
import type { BaseItem } from "@/api/types";
import { accountStorage } from "@/api/pending";

export interface Session {
  at: number;
  seconds: number;
  title: string;
  id: string;
  parent?: string;
  engine: string;
  genres: string[];
  studios: string[];
}
// Checkpoint only the playing row between pauses. After a crash the next reader
// folds it into the saved list. A different playback session flushes both rows.
function checkpoint(key: string): Session | undefined {
  try {
    const row = JSON.parse(localStorage.getItem(key + ".playing") ?? "null");
    if (Number.isFinite(row?.seconds) && Number.isFinite(row?.at)) return row;
  } catch { /* ignore an unreadable checkpoint */ }
}

export function readSessions(key: string): Session[] {
  try {
    const rows = JSON.parse(localStorage.getItem(key) ?? "[]");
    const active = checkpoint(key);
    const valid = Array.isArray(rows) ? rows.filter((r) => Number.isFinite(r?.seconds) && Number.isFinite(r?.at)) : [];
    return active ? [active, ...valid.filter(r => r.at !== active.at)].slice(0, 2000) : valid;
  } catch {
    return [];
  }
}
export const historyKey = (id: string) => accountStorage("argent.sessions", id);
export function saveSessions(key: string, rows: Session[]) {
  try {
    localStorage.setItem(key, JSON.stringify(rows.slice(0, 2000)));
    localStorage.removeItem(key + ".playing");
    return true;
  } catch {
    return false;
  }
}
export function useSession(item: BaseItem, engine: string) {
  const id = useAuth().user?.Id ?? "";
  const key = historyKey(id);
  const callback = useRef((_position: number, _paused: boolean) => {});
  useEffect(() => {
    const row: Session = {
      at: Date.now(),
      seconds: 0,
      id: item.Id,
      parent: item.SeriesId,
      engine,
      genres: item.Genres ?? [],
      studios: item.Studios?.map((s) => s.Name) ?? [],
      title: item.Type === "Episode" ? item.SeriesName + " · S" + item.ParentIndexNumber + " E" + item.IndexNumber : item.Name,
    };
    let previous: { at: number; position: number } | undefined,
      saved = 0;
    let pending = false;
    function save() {
      if (row.seconds < 1 || (!pending && row.seconds === saved)) return;
      if (saveSessions(key, [row, ...readSessions(key).filter((s) => s.at !== row.at)])) {
        saved = row.seconds;
        pending = false;
      }
    }
    callback.current = (position, paused) => {
      const now = Date.now();
      if (previous && position > previous.position) {
        const dt = (now - previous.at) / 1000;
        // Count wall time only when the playhead moves. Do not count seeks or suspensions.
        if (dt > 0 && dt < 15 && position - previous.position <= dt * 4 + 0.5) row.seconds += dt;
      }
      previous = paused ? undefined : { at: now, position };
      if (paused) save();
      else if (row.seconds - saved >= 20) {
        const previousRow = checkpoint(key);
        if (previousRow && previousRow.at !== row.at) return save();
        try {
          localStorage.setItem(key + ".playing", JSON.stringify(row));
          pending = true;
          saved = row.seconds;
        } catch { save(); }
      }
    };
    window.addEventListener("pagehide", save);
    return () => {
      save();
      window.removeEventListener("pagehide", save);
    };
  }, [key, item.Id, engine]);
  return callback;
}
