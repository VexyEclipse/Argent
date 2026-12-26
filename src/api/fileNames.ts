// What a file's path says about the episode in it: its folder, the release group, the
// season and number, and the name it goes by. Files are named by people, so all of this
// is a reading, used where Jellyfin has nothing or something else entirely.

import type { BaseItem } from "./types";

export const pathOf = (e: Pick<BaseItem, "MediaSources" | "Path">) => e.MediaSources?.[0]?.Path ?? e.Path;

/** The folder a file is in, as compared and remembered ("d:/shows/x/season 1"); null when unknown. */
export function folderOf(path: string | undefined): string | null {
  const p = path?.replace(/\\/g, "/");
  const i = p?.lastIndexOf("/") ?? -1;
  return p && i > 0 ? p.slice(0, i).toLowerCase() : null;
}

/** The file's name without its extension. */
const fileOf = (path: string | undefined) => (path?.split(/[\\/]/).pop() ?? "").replace(/\.[a-z0-9]{2,4}$/i, "");

/** Without what's in brackets: release groups, formats, checksums, years. */
const withoutTags = (s: string) => s.replace(/\[[^\]]*\]|\([^)]*\)|\{[^}]*\}/g, " ");

/** Lower case, with dots, dashes and underscores as spaces. */
const words = (s: string) =>
  s
    .toLowerCase()
    .replace(/[\s_.-]+/g, " ")
    .trim();

/** The release group in a file name's leading brackets ("[Group]Show_-_01" → "Group"). */
export function releaseGroup(path: string | undefined): string | undefined {
  const file = path?.split(/[\\/]/).pop() ?? "";
  return /^\[([^\]]+)\]/.exec(file)?.[1].trim() || undefined;
}

/** Every number in a file's name, tags left out, with the words before it: "Show 2 - 05.mkv" → 2 after "show", 5 after "show 2". */
export function numbersIn(path: string | undefined): { before: string; n: number }[] {
  const file = withoutTags(fileOf(path));
  return [...file.matchAll(/(?:^|[\s_.-])(?:e|ep|episode)?[\s.]?(\d{1,3})(?:v\d)?(?=$|[\s_.-])/gi)].map((m) => ({
    before: words(file.slice(0, m.index)),
    n: Number(m[1]),
  }));
}

/** The episode number in a file name once tags are gone: "[Group] Show 05 [BD 1080 x265].mkv" → 5. */
export function numberInTitle(path: string | undefined): number | null {
  const found = numbersIn(path);
  return found.length ? found[found.length - 1].n : null;
}

const COUNT_WORDS = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
const ORDINAL_WORDS = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth"];
const ROMAN = ["i", "ii", "iii", "iv", "v", "vi", "vii", "viii", "ix", "x"];
const PART = "(?:season|series|part|cour|staffel|saison|temporada)";

/**
 * The season a folder's name says it holds, whatever Jellyfin made of it: "Season 2",
 * "Part 2", "Part II", "Season Two", "2nd Season", "Second Season", "S2". Null when the
 * name says none ("Original", "Specials").
 */
export function folderSeason(name: string): number | null {
  const n = name.toLowerCase().replace(/[._]+/g, " ").trim();
  const counted = new RegExp(`\\b${PART}\\s*-?\\s*(\\d{1,2}|${ROMAN.join("|")}|${COUNT_WORDS.join("|")})\\b`).exec(n);
  if (counted) {
    const w = counted[1];
    return /^\d+$/.test(w) ? Number(w) : COUNT_WORDS.indexOf(w) + 1 || ROMAN.indexOf(w) + 1;
  }
  const ordinal = new RegExp(`\\b(?:(\\d{1,2})(?:st|nd|rd|th)|(${ORDINAL_WORDS.join("|")}))\\s+${PART}\\b`).exec(n);
  if (ordinal) return ordinal[1] ? Number(ordinal[1]) : ORDINAL_WORDS.indexOf(ordinal[2]) + 1;
  const short = /^s(\d{1,2})$/.exec(n);
  return short ? Number(short[1]) : null;
}

/** The season a folder or the start of a file name gives: "S2" anywhere in it, else as folderSeason reads it. */
export function saidSeason(text: string): number | null {
  const found = new Set([...words(withoutTags(text)).matchAll(/\bs(\d{1,2})(?!\d)/g)].map((m) => Number(m[1])));
  // "S1-S4" is a whole show's folder.
  return found.size ? (found.size === 1 ? [...found][0] : null) : folderSeason(text);
}

const OVA = /(?:^|[^a-z])(?:ova|oad)s?(?![a-z])/i;

export interface FileName {
  group?: string;
  /** The name before the episode's number, letters and digits only and without a season or year; null when there's none. */
  title: string | null;
  /** The season the file's name gives, else its folder's. */
  season: number | null;
  ova: boolean;
}

/** What an episode's file goes by. `n` is its number, to find the name before it. */
export function describeFile(path: string | undefined, n: number | undefined): FileName {
  const file = withoutTags(fileOf(path));
  const folder = path?.split(/[\\/]/).slice(-2, -1)[0] ?? "";
  const code = /S(\d{1,2})\s*E\d/i.exec(file);
  const before = code ? words(file.slice(0, code.index)) : (numbersIn(path).find((x) => x.n === n)?.before ?? "");
  const title = before
    .replace(/\bs\d{1,2}\b|\b(?:season|part|cour) \d{1,2}\b|\b\d(?:st|nd|rd|th) (?:season|part|cour)\b|\b(?:19|20)\d\d\b/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, "");
  return {
    group: releaseGroup(path)?.toLowerCase(),
    title: title || null,
    season: code ? Number(code[1]) : (saidSeason(before) ?? saidSeason(folder)),
    ova: OVA.test(file) || OVA.test(withoutTags(folder)),
  };
}

/** A folder's name to show: "[Group] 02 - Second Series [BD]" → "Second Series". */
export function folderTitle(path: string | undefined): string {
  const folder = path?.split(/[\\/]/).slice(-2, -1)[0] ?? "";
  const plain = withoutTags(folder)
    .replace(/^\s*s?\d{1,3}\s*[-)]+\s*/i, "")
    .replace(/\s+/g, " ")
    .trim();
  return plain || folder;
}
