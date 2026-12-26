// Pure player rules: where playback starts, which subtitle changes need a new stream,
// skip and Up Next timing, and what a silent or blank stream means. Covered by
// playerLogic.test.ts; the player component only wires them to the video element.

import type { BaseItem, MediaSegment } from "@/api/types";

const TICKS = 10_000_000;

export const UP_NEXT_SECONDS = 30;
export const MAX_UNATTENDED_EPISODES = 3;
export const SKIPPABLE = ["Intro", "Recap", "Preview", "Commercial"] as const;

/** An explicit ?start= wins; otherwise resume, unless the title is basically finished. */
export function startTicks(item: Pick<BaseItem, "UserData">, startParam: string | null): number {
  if (startParam !== null && startParam !== "" && Number.isFinite(Number(startParam))) return Math.max(0, Number(startParam)) * TICKS;
  const resume = item.UserData?.PlaybackPositionTicks ?? 0;
  return (item.UserData?.PlayedPercentage ?? 0) < 95 ? resume : 0;
}

interface TrackState {
  subtitleIndex?: number;
  textTracks: { index: number }[];
  assTracks: { index: number }[];
}

const clientSide = (s: TrackState, index?: number) => s.textTracks.some((t) => t.index === index) || s.assTracks.some((t) => t.index === index);

/**
 * Switching to a subtitle this page draws itself is instant. Anything else (an image
 * subtitle, or leaving one that's burned in) needs the server to build a new stream.
 */
export function subtitleChange(state: TrackState, index: number): "local" | "reload" {
  const burned = state.subtitleIndex !== undefined && state.subtitleIndex >= 0 && !clientSide(state, state.subtitleIndex);
  if (index === -1 || clientSide(state, index)) return burned ? "reload" : "local";
  return "reload";
}

/** The C key: subtitles off when on, else the first text track. */
export function toggledSubtitle(state: TrackState): number {
  return state.subtitleIndex !== undefined && state.subtitleIndex >= 0 ? -1 : (state.textTracks[0]?.index ?? -1);
}

/** The intro, recap or ad being played, with a second's margin so the button doesn't flash at the end. */
export function activeSkip(segments: readonly MediaSegment[] | undefined, seconds: number): MediaSegment | undefined {
  return segments?.find(
    (s) => (SKIPPABLE as readonly string[]).includes(s.Type) && seconds >= s.StartTicks / TICKS && seconds < s.EndTicks / TICKS - 1,
  );
}

/** The end credits being played (the outro segment). */
export function activeCredits(segments: readonly MediaSegment[] | undefined, seconds: number): MediaSegment | undefined {
  return segments?.find((s) => s.Type === "Outro" && seconds >= s.StartTicks / TICKS && seconds < s.EndTicks / TICKS - 1);
}

/** "Skip Intro", "Skip Recap", "Skip Credits", "Skip Ad"… or the name given to a learned skip. */
export function skipLabel(type: MediaSegment["Type"], label?: string): string {
  if (label) return `Skip ${label}`;
  if (type === "Commercial") return "Skip Ad";
  if (type === "Outro") return "Skip Credits";
  return `Skip ${type}`;
}

export interface AutoSkipPrefs {
  /** Jump past intros as they start. */
  intro: boolean;
  /** Go straight to the next episode when the credits start. */
  credits: boolean;
}

/**
 * What to skip on its own right now: an intro, or the credits when there's a next episode
 * to go to (a film's credits may hide a final scene). Each segment once, so seeking back
 * into one you chose to watch is left alone. A skip Argent learned from your own skips
 * follows its own choice (ask, or skip automatically), whatever the setting for intros.
 */
export function autoSkipNow(
  segments: readonly MediaSegment[] | undefined,
  seconds: number,
  prefs: AutoSkipPrefs,
  opts: { hasNext: boolean; done: ReadonlySet<string> },
): MediaSegment | undefined {
  const intro = activeSkip(segments, seconds);
  if (intro && !opts.done.has(intro.Id) && (intro.Source === "learned" ? intro.Auto === true : prefs.intro && intro.Type === "Intro")) return intro;
  const credits = activeCredits(segments, seconds);
  if (prefs.credits && opts.hasNext && credits && !opts.done.has(credits.Id)) return credits;
  return undefined;
}

/** The chapter a time falls in, by its place in the list (-1 without any). */
export function chapterIndexAt(chapters: BaseItem["Chapters"], seconds: number): number {
  let at = -1;
  chapters?.forEach((c, i) => {
    if (c.StartPositionTicks / 10_000_000 <= seconds) at = i;
  });
  return at;
}

/**
 * Page Up: where the next chapter starts, or nothing at the last chapter or without any.
 * The second's margin keeps a seek that lands just short of a chapter from finding it again.
 */
export function nextChapter(chapters: BaseItem["Chapters"], seconds: number): number | undefined {
  return chapters
    ?.map((c) => c.StartPositionTicks / TICKS)
    .sort((a, b) => a - b)
    .find((t) => t > seconds + 1);
}

/** The Up Next card in Argent's own player shows for the last this many seconds. */
export const UP_NEXT_CARD_SECONDS = 10;

/**
 * When Argent's own player shows Up Next: the last ten seconds, so the credits and anything
 * after them play out. The card never moves on by itself; the episode ending does.
 */
export const upNextCardAt = (durationSeconds: number) => durationSeconds - UP_NEXT_CARD_SECONDS;

/**
 * When the native players (Android) show their Next button: at the credits (outro
 * segment), else 30 seconds from the end. It's only a button: they move on when the
 * episode ends.
 */
export function upNextAt(segments: readonly MediaSegment[] | undefined, durationSeconds: number): number {
  const outro = segments?.find((s) => s.Type === "Outro");
  return outro ? outro.StartTicks / TICKS : durationSeconds - UP_NEXT_SECONDS;
}

export function outroStart(segments: readonly MediaSegment[] | undefined): number | undefined {
  const outro = segments?.find((s) => s.Type === "Outro");
  return outro ? outro.StartTicks / TICKS : undefined;
}

export interface DecodeReport {
  hasAudioTrack: boolean;
  /** Bytes of audio the browser decoded, where it reports that (Chromium); null elsewhere. */
  audioBytes: number | null;
  /** Firefox's own flag; null elsewhere. */
  mozHasAudio: boolean | null;
  /** Frames decoded, where trustworthy (Direct Play, page visible); null otherwise. */
  videoFrames: number | null;
}

/**
 * A browser can accept a file yet drop a track it can't decode, playing the picture in
 * silence (or the sound over black) without an error. Given a few seconds of playback,
 * says which one is missing.
 */
export function missingTrack(r: DecodeReport): "audio" | "picture" | null {
  if (r.hasAudioTrack && (r.audioBytes === 0 || r.mozHasAudio === false)) return "audio";
  if (r.videoFrames === 0) return "picture";
  return null;
}

/** With "Ask if I'm still watching" on, autoplay stops after a few unattended episodes and asks first. */
export const shouldAskStillWatching = (chain: number, enabled: boolean) => enabled && chain >= MAX_UNATTENDED_EPISODES;

/**
 * Keys the player already uses (see the keyboard handler in PlayerPage), so a shortcut the
 * viewer picks can't take one over. Case matters: Shift+N is next, n is free.
 */
export const PLAYER_KEYS: readonly string[] = [
  " ", "k", "Enter", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "j", "l", "f", "m", "c", "N", "P", "s", "S",
  "PageUp", "Escape", "Backspace", "Tab",
];
const MODIFIERS = ["Shift", "Control", "Alt", "Meta", "AltGraph", "CapsLock", "OS"];
/** Keys the browser or system acts on before the page sees them. */
const RESERVED = ["F5", "F11", "F12", "Unidentified", "Dead"];

/** Shift, Ctrl…: held for another key, never a shortcut by themselves. */
export const isModifierKey = (key: string) => MODIFIERS.includes(key);

/** Why a key can't open something in the player, or null when it can. */
export function shortcutProblem(e: Pick<KeyboardEvent, "key" | "ctrlKey" | "altKey" | "metaKey">): string | null {
  if (e.ctrlKey || e.altKey || e.metaKey) return "Pick a key without Ctrl, Alt or ⌘: the browser keeps those";
  if (e.key.startsWith("Media") || e.key.startsWith("Browser") || e.key.startsWith("Audio") || RESERVED.includes(e.key)) return "The system or browser keeps that key";
  if (PLAYER_KEYS.includes(e.key)) return "The player already uses that key";
  return null;
}

/** A key as the viewer knows it: "E", "Shift+E", "Space", "F2"… */
export function keyLabel(key: string): string {
  if (key === " ") return "Space";
  if (key.length === 1 && key !== key.toLowerCase()) return `Shift+${key}`;
  return key.length === 1 ? key.toUpperCase() : key;
}
