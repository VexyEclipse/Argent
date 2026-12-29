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
export function readSessions(key: string): Session[] {
  try {
    const rows = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(rows) ? rows.filter((r) => Number.isFinite(r?.seconds) && Number.isFinite(r?.at)) : [];
  } catch {
    return [];
  }
}
export const historyKey = (id: string) => accountStorage("argent.sessions", id);
export function saveSessions(key: string, rows: Session[]) {
  try {
    localStorage.setItem(key, JSON.stringify(rows.slice(0, 2000)));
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
    function save() {
      if (row.seconds < 1 || row.seconds === saved) return;
      if (saveSessions(key, [row, ...readSessions(key).filter((s) => s.at !== row.at)])) saved = row.seconds;
    }
    callback.current = (position, paused) => {
      const now = Date.now();
      if (previous && position > previous.position) {
        const dt = (now - previous.at) / 1000;
        // Count wall time only when the playhead moves. Do not count seeks or suspensions.
        if (dt > 0 && dt < 15 && position - previous.position <= dt * 4 + 0.5) row.seconds += dt;
      }
      previous = paused ? undefined : { at: now, position };
      if (paused || row.seconds - saved >= 20) save();
    };
    window.addEventListener("pagehide", save);
    return () => {
      save();
      window.removeEventListener("pagehide", save);
    };
  }, [key, item.Id, engine]);
  return callback;
}
