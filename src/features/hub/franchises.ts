import type { IndexEntry } from "@/api/libraryIndex";
import { baseTitle, titleWords } from "@/api/titles";
import { summariseEpisodes, type EpisodeLite } from "@/features/vault/logic";

export const walkingDead = "The Walking Dead";
export const stories = [
  { title: walkingDead, year: 2010, role: "Original series" },
  { title: "Fear the Walking Dead", year: 2015, role: "Companion series" },
  { title: "The Walking Dead: World Beyond", year: 2020, role: "Limited series" },
  { title: "Tales of the Walking Dead", year: 2022, role: "Anthology" },
  { title: "The Walking Dead: Dead City", year: 2023, role: "Maggie & Negan" },
  { title: "The Walking Dead: Daryl Dixon", year: 2023, role: "Daryl’s story" },
  { title: "The Walking Dead: The Ones Who Live", year: 2024, role: "Rick & Michonne" },
];
export const webSeries = [
  ["Torn Apart", 2011],
  ["Cold Storage", 2012],
  ["The Oath", 2013],
  ["Flight 462", 2015],
  ["Passage", 2016],
  ["Red Machete", 2017],
  ["The Althea Tapes", 2019],
  ["Dead in the Water", 2022],
] as const;
const plain = (name: string) => titleWords(baseTitle(name.replace(/\s*\((?:19|20)\d\d\)\s*$/, ""))).join(" ");
function aliases(item: IndexEntry) {
  return [item.name, item.original ?? ""]
    .map(plain)
    .filter(Boolean)
    .map((n) => n.replace(/^(?:(fear|tales of) )?twd(?= |$)/, (_, prefix) => (prefix ? prefix + " " : "") + "the walking dead"));
}
export function hasStory(item: IndexEntry, title: string) {
  const wanted = plain(title);
  return (
    item.type === "Series" &&
    aliases(item).some((expanded) => {
      return (
        expanded === wanted || "the " + expanded === wanted || (wanted === "the walking dead daryl dixon" && expanded.startsWith(wanted + " the book of carol"))
      );
    })
  );
}

type Group = { name: string; items: IndexEntry[] };
// Never infer ownership from membership. Require a whole phrase or a provider collection.
function label(item: IndexEntry) {
  for (const name of aliases(item)) {
    if (/^(?:(?:fear|tales of) )?(?:the )?walking dead(?: |$)/.test(name) && item.type === "Series" && (item.year === undefined || item.year >= 2010))
      return { key: "twd", name: walkingDead };
    if (/^(?:super )?dragon ?ball(?: |$)/.test(name)) return { key: "db", name: "Dragon Ball" };
  }
  if (item.type === "Movie" && item.ids.TmdbCollection) return { key: "collection:" + item.ids.TmdbCollection, name: baseTitle(item.name).split(/[:：]/)[0] };
  const main = baseTitle(item.name)
    .split(/[:：]|\s[–—-]\s/)[0]
    .trim();
  const key = plain(main);
  if (!key || key.length < 5) return;
  return { key: "name:" + key, name: main };
}

export function franchiseGroups(index: IndexEntry[]) {
  const byGroup = new Map<string, Group>(),
    byId = new Map<string, Group>();
  for (const item of index) {
    const tag = label(item);
    if (!tag) continue;
    let group = byGroup.get(tag.key);
    if (!group) byGroup.set(tag.key, (group = { name: tag.name, items: [] }));
    group.items.push(item);
  }
  for (const [key, group] of byGroup) {
    const { items } = group;
    if (key.startsWith("name:") && new Set(items.map((i) => titleWords(i.name).join(" "))).size < 2) continue;
    if (items.length === 1 && key !== "twd") continue;
    items.sort((a, b) => (a.year ?? 9999) - (b.year ?? 9999) || a.name.localeCompare(b.name));
    for (const i of items) byId.set(i.id, group);
  }
  return byId;
}

export function seasonStats(id: string, episodes: EpisodeLite[]) {
  const local = episodes.filter((ep) => ep.LocationType !== "Virtual").map((ep) => ({ ...ep, SeriesId: id }));
  const summary = summariseEpisodes(local).get(id);
  if (!summary) return;
  const watched = summariseEpisodes(local.filter((ep) => ep.UserData?.Played)).get(id);
  return { ...summary, playedBySeason: watched?.perSeason ?? {}, played: watched?.inventory ?? {} };
}
export function counted(n: number, name: string) {
  return n + " " + name + (n === 1 ? "" : "s");
}
