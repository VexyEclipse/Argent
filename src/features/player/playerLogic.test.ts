import { describe, expect, it } from "vitest";
import type { MediaSegment } from "@/api/types";
import {
  chapterIndexAt,
  activeCredits,
  activeSkip,
  autoSkipNow,
  missingTrack,
  skipLabel,
  nextChapter,
  shouldAskStillWatching,
  startTicks,
  subtitleChange,
  toggledSubtitle,
  upNextAt,
  upNextCardAt,
  isModifierKey,
  keyLabel,
  shortcutProblem,
} from "./playerLogic";

const T = 10_000_000;
const seg = (Type: MediaSegment["Type"], start: number, end: number): MediaSegment => ({ Id: Type, ItemId: "i", Type, StartTicks: start * T, EndTicks: end * T });

describe("startTicks", () => {
  const item = { UserData: { PlaybackPositionTicks: 600 * T, PlayedPercentage: 40 } };
  it("resumes by default", () => expect(startTicks(item as never, null)).toBe(600 * T));
  it("honours ?start=", () => expect(startTicks(item as never, "0")).toBe(0));
  it("starts over when basically finished", () => expect(startTicks({ UserData: { PlaybackPositionTicks: 5000 * T, PlayedPercentage: 97 } } as never, null)).toBe(0));
  it("ignores a broken ?start=", () => expect(startTicks(item as never, "abc")).toBe(600 * T));
});

describe("subtitleChange", () => {
  const state = { subtitleIndex: 3, textTracks: [{ index: 3 }, { index: 4 }], assTracks: [{ index: 5 }] };
  it("switches between drawn subtitles instantly", () => {
    expect(subtitleChange(state, 4)).toBe("local");
    expect(subtitleChange(state, 5)).toBe("local");
    expect(subtitleChange(state, -1)).toBe("local");
  });
  it("needs a new stream for an image subtitle", () => expect(subtitleChange(state, 7)).toBe("reload"));
  it("needs a new stream to drop a burned-in subtitle", () => expect(subtitleChange({ ...state, subtitleIndex: 7 }, -1)).toBe("reload"));
  it("C toggles off, then on to the first text track", () => {
    expect(toggledSubtitle(state)).toBe(-1);
    expect(toggledSubtitle({ ...state, subtitleIndex: -1 })).toBe(3);
  });
});

describe("segments", () => {
  const segments = [seg("Intro", 60, 150), seg("Outro", 1300, 1400)];
  it("offers to skip the intro, except in its last second", () => {
    expect(activeSkip(segments, 80)?.Type).toBe("Intro");
    expect(activeSkip(segments, 149.5)).toBeUndefined();
    expect(activeSkip(segments, 1350)).toBeUndefined();
  });
  it("shows the native players' Next button at the credits, else 30 s from the end", () => {
    expect(upNextAt(segments, 1400)).toBe(1300);
    expect(upNextAt([], 1400)).toBe(1370);
  });
  it("shows the Up Next card for the last 10 s, after the credits", () => expect(upNextCardAt(1400)).toBe(1390));
});

describe("chapterIndexAt", () => {
  const chapters = [0, 600, 1200].map((s) => ({ StartPositionTicks: s * 10_000_000 }));
  it("finds the chapter a time falls in", () => {
    expect(chapterIndexAt(chapters, 0)).toBe(0);
    expect(chapterIndexAt(chapters, 599)).toBe(0);
    expect(chapterIndexAt(chapters, 600)).toBe(1);
    expect(chapterIndexAt(chapters, 9000)).toBe(2);
    expect(chapterIndexAt(undefined, 10)).toBe(-1);
  });
});

describe("nextChapter", () => {
  const chapters = [600, 0, 1200].map((s) => ({ StartPositionTicks: s * T }));
  it("finds the next chapter, in any order", () => {
    expect(nextChapter(chapters, 30)).toBe(600);
    expect(nextChapter(chapters, 700)).toBe(1200);
  });
  it("moves on from a seek that landed just short", () => expect(nextChapter(chapters, 599.8)).toBe(1200));
  it("does nothing at the last chapter or without chapters", () => {
    expect(nextChapter(chapters, 1250)).toBeUndefined();
    expect(nextChapter([], 30)).toBeUndefined();
    expect(nextChapter(undefined, 30)).toBeUndefined();
  });
});

describe("missingTrack", () => {
  const ok = { hasAudioTrack: true, audioBytes: 1000, mozHasAudio: null, videoFrames: 200 };
  it("passes healthy playback", () => expect(missingTrack(ok)).toBeNull());
  it("spots silence in Chromium and Firefox", () => {
    expect(missingTrack({ ...ok, audioBytes: 0 })).toBe("audio");
    expect(missingTrack({ ...ok, audioBytes: null, mozHasAudio: false })).toBe("audio");
  });
  it("doesn't call a silent file silent", () => expect(missingTrack({ ...ok, hasAudioTrack: false, audioBytes: 0 })).toBeNull());
  it("spots a missing picture", () => expect(missingTrack({ ...ok, videoFrames: 0 })).toBe("picture"));
  it("ignores counters that aren't reported", () => expect(missingTrack({ hasAudioTrack: true, audioBytes: null, mozHasAudio: null, videoFrames: null })).toBeNull());
});

it("asks if anyone's watching after three unattended episodes", () => {
  expect(shouldAskStillWatching(2, true)).toBe(false);
  expect(shouldAskStillWatching(3, true)).toBe(true);
  expect(shouldAskStillWatching(5, false)).toBe(false);
});

describe("skipping", () => {
  const segments = [seg("Intro", 60, 150), seg("Outro", 1300, 1400)];
  const on = { intro: true, credits: true };

  it("finds the credits and names each skip", () => {
    expect(activeCredits(segments, 1310)?.Type).toBe("Outro");
    expect(activeCredits(segments, 1000)).toBeUndefined();
    expect(skipLabel("Intro")).toBe("Skip Intro");
    expect(skipLabel("Outro")).toBe("Skip Credits");
    expect(skipLabel("Commercial")).toBe("Skip Ad");
  });

  it("skips intros and credits only when switched on", () => {
    expect(autoSkipNow(segments, 70, on, { hasNext: true, done: new Set() })?.Type).toBe("Intro");
    expect(autoSkipNow(segments, 70, { intro: false, credits: true }, { hasNext: true, done: new Set() })).toBeUndefined();
    expect(autoSkipNow(segments, 1310, on, { hasNext: true, done: new Set() })?.Type).toBe("Outro");
  });

  it("leaves a film's credits and a segment you went back to", () => {
    expect(autoSkipNow(segments, 1310, on, { hasNext: false, done: new Set() })).toBeUndefined();
    expect(autoSkipNow(segments, 70, on, { hasNext: true, done: new Set(["Intro"]) })).toBeUndefined();
  });
});

describe("player shortcuts", () => {
  const press = (key: string, mods: Partial<Record<"ctrlKey" | "altKey" | "metaKey", boolean>> = {}) => ({ key, ctrlKey: false, altKey: false, metaKey: false, ...mods });
  it("takes a free key", () => {
    expect(shortcutProblem(press("e"))).toBeNull();
    expect(shortcutProblem(press("n"))).toBeNull();
    expect(shortcutProblem(press("F2"))).toBeNull();
  });
  it("refuses keys the player uses, case and all", () => {
    expect(shortcutProblem(press("s"))).toMatch(/already/);
    expect(shortcutProblem(press("N"))).toMatch(/already/);
    expect(shortcutProblem(press(" "))).toMatch(/already/);
  });
  it("refuses keys the browser or system keeps", () => {
    expect(shortcutProblem(press("e", { ctrlKey: true }))).toMatch(/Ctrl/);
    expect(shortcutProblem(press("F5"))).toMatch(/system/);
    expect(shortcutProblem(press("MediaPlayPause"))).toMatch(/system/);
  });
  it("names keys", () => {
    expect(keyLabel("e")).toBe("E");
    expect(keyLabel("E")).toBe("Shift+E");
    expect(keyLabel(" ")).toBe("Space");
    expect(keyLabel("F2")).toBe("F2");
    expect(isModifierKey("Shift")).toBe(true);
  });
});
