import { folderSeason } from "./duplicates";
import type { BaseItem } from "./types";

export const TICKS_PER_SECOND = 10_000_000;
export const TICKS_PER_MINUTE = 600_000_000;

export function formatRuntime(ticks?: number): string {
  if (!ticks || ticks <= 0) return "";
  const totalMinutes = Math.round(ticks / TICKS_PER_MINUTE);
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  return h ? `${h}h ${m}m` : `${m}m`;
}

export function formatClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) seconds = 0;
  const s = Math.floor(seconds % 60);
  const m = Math.floor((seconds / 60) % 60);
  const h = Math.floor(seconds / 3600);
  const pad = (n: number) => String(n).padStart(2, "0");
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

export function endsAt(ticks?: number, fromTicks = 0): string {
  if (!ticks) return "";
  const remainingMs = (ticks - fromTicks) / 10_000;
  return new Date(Date.now() + remainingMs).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export function yearOf(item: BaseItem): number | undefined {
  if (item.ProductionYear) return item.ProductionYear;
  if (item.PremiereDate) {
    const y = new Date(item.PremiereDate).getFullYear();
    if (!Number.isNaN(y)) return y;
  }
  return undefined;
}

export function yearRange(item: BaseItem): string {
  const start = yearOf(item);
  if (!start) return "";
  if (item.Type !== "Series") return String(start);
  if (item.Status === "Continuing") return `${start} – present`;
  const end = item.EndDate ? new Date(item.EndDate).getFullYear() : undefined;
  return end && end !== start ? `${start} – ${end}` : String(start);
}

/**
 * Overviews and descriptions carry a little HTML (<br>, <i>) and entities, from AniList and
 * from some of Jellyfin's metadata providers. Text only, with a line break for each <br>.
 */
export function plainText(html: string | undefined): string | undefined {
  if (!html) return undefined;
  const text = html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;|&rsquo;/g, "'")
    .replace(/&mdash;/g, "—")
    .replace(/&ndash;/g, "–")
    .replace(/&hellip;/g, "…")
    .replace(/&amp;/g, "&")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return text || undefined;
}

export function episodeCode(item: BaseItem): string {
  if (item.Type !== "Episode") return "";
  const s = item.ParentIndexNumber;
  const e = item.IndexNumber;
  if (s === undefined || e === undefined) return "";
  const end = item.IndexNumberEnd ? `–${item.IndexNumberEnd}` : "";
  return `S${s} · E${e}${end}`;
}

export function progressOf(item: BaseItem): number {
  const pct = item.UserData?.PlayedPercentage;
  if (pct && pct > 0) return Math.min(100, pct);
  const pos = item.UserData?.PlaybackPositionTicks;
  if (pos && item.RunTimeTicks) return Math.min(100, (pos / item.RunTimeTicks) * 100);
  return 0;
}

export function cardSubtitle(item: BaseItem): string {
  if (item.Type === "Episode") {
    return [item.SeriesName, episodeCode(item)].filter(Boolean).join(" · ");
  }
  if (item.Type === "Series") return yearRange(item);
  if (item.Type === "BoxSet") return item.ChildCount ? `${item.ChildCount} titles` : "Collection";
  const y = yearOf(item);
  return y ? String(y) : "";
}

/**
 * How many seasons a show has: its numbered seasons, each counted once (Jellyfin lists a
 * season once per folder it's in). Specials and folders that aren't seasons ("Original",
 * "Season Unknown") don't count; one named for a season Jellyfin didn't number ("Part 2")
 * counts as that season.
 */
export function seasonTotal(seasons: Pick<BaseItem, "IndexNumber" | "Name">[]): number {
  const numbers = new Set<number>();
  for (const s of seasons) {
    const n = s.IndexNumber ?? folderSeason(s.Name ?? "");
    if (n !== null && n > 0) numbers.add(n);
  }
  return numbers.size;
}

/** What an encoder writes as a track's title when nobody named it. */
const TRACK_JUNK =
  /^(GPAC\b.*|(ISO|Core|Apple)\s+(Audio|Video|Media|Sound)\b.*(Handler|produced by.*)|L-SMASH\b.*Handler|Mainconcept\b.*|(Sound|Video|Subtitle|Text)Handler?)$/i;

/** A video, audio or subtitle track by name ("English - AAC - Stereo"), without the encoder's filler. */
export function trackTitle(s: { DisplayTitle?: string; Language?: string; Codec?: string; Index: number }): string {
  const parts = (s.DisplayTitle ?? "").split(" - ").map((p) => p.trim());
  const title = parts.filter((p) => p && !TRACK_JUNK.test(p)).join(" - ");
  return title || [s.Language, s.Codec?.toUpperCase()].filter(Boolean).join(" · ") || `Track ${s.Index}`;
}

export function seasonCountLabel(count?: number): string {
  if (!count) return "";
  return count === 1 ? "1 Season" : `${count} Seasons`;
}

export function joinDots(parts: (string | number | undefined | null | false)[]): string {
  return parts.filter((p) => p !== undefined && p !== null && p !== false && p !== "").join("  ·  ");
}

/** "Today", "Tomorrow", a weekday within the week, else a short date. Local time. */
export function airDateLabel(iso: string | undefined, now = new Date()): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const startOf = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((startOf(date) - startOf(now)) / 86_400_000);
  if (days === 0) return "Today";
  if (days === 1) return "Tomorrow";
  if (days === -1) return "Yesterday";
  if (days > 1 && days < 7) return date.toLocaleDateString(undefined, { weekday: "long" });
  // January seen from December needs no year; the same month a year on does.
  const near = date.getFullYear() === now.getFullYear() || (days > 0 && days < 300);
  return date.toLocaleDateString(undefined, { day: "numeric", month: "short", year: near ? undefined : "numeric" });
}
