import { parseAniList, buildLookup, findOwned, findRelated, type TrendEntry } from "@/features/trending/logic";
import { normaliseTitle } from "@/api/titles";
import type { IndexEntry } from "@/api/libraryIndex";
import type { BaseItem } from "@/api/types";
import type { Part } from "./state";

const fields = `id idMal format status type isAdult seasonYear startDate{year month day} episodes averageScore genres
 description(asHtml:false) siteUrl title{romaji english native} synonyms coverImage{large} bannerImage studios(isMain:true){nodes{name}}`;
const query = `query($page:Int,$tag:String,$text:String,$id:Int,$detail:Boolean!){
 Page(page:$page,perPage:40){media(type:ANIME,isAdult:false,tag:$tag,search:$text,id:$id,sort:POPULARITY_DESC){
 ${fields}
 relations{edges{relationType node{id idMal type title{romaji english} ... @include(if:$detail){${fields} relations{edges{relationType node{id idMal type title{romaji english}}}}}}}}
 }}}`;
interface Node {
  id: number;
  type: string;
  isAdult?: boolean;
  status?: string;
  format: string;
  episodes?: number;
  startDate?: { year: number; month: number; day: number };
  relations?: { edges: { relationType: string; node: Node }[] };
}
export type Candidate = TrendEntry & { date?: string; status?: string; medium: string; relation?: string };
function parse(n: Node): Candidate | undefined {
  if (n.type !== "ANIME" || n.isAdult !== false) return;
  const entry = parseAniList({ data: { Page: { media: [n] } } })[0];
  const d = n.startDate;
  const date = d?.year && d.month && d.day ? [d.year, String(d.month).padStart(2, "0"), String(d.day).padStart(2, "0")].join("-") : undefined;
  if (entry) return { ...entry, date, medium: n.format, status: n.status };
}
export async function catalogue(opts: { tag?: string; text?: string; id?: number; page?: number }, signal?: AbortSignal) {
  const response = await fetch("https://graphql.anilist.co", {
    method: "POST",
    credentials: "omit",
    referrerPolicy: "no-referrer",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({
      query: opts.id ? query.replace("perPage:40", "perPage:1") : opts.text ? query.replace("POPULARITY_DESC", "SEARCH_MATCH") : query,
      variables: { page: 1, ...opts, detail: !!opts.id },
    }),
    signal,
  });
  if (!response.ok) throw new Error(response.status === 429 ? "AniList is busy. Please retry later." : "AniList unavailable (" + response.status + ")");
  const json = (await response.json()) as { data?: { Page: { media: Node[] } } };
  if (!json.data?.Page?.media) throw new Error("No usable catalogue data");
  const result: Candidate[] = [];
  for (const node of json.data.Page.media) {
    const item = parse(node);
    if (!item) continue;
    result.push(item);
    if (opts.id)
      for (const edge of node.relations?.edges ?? []) {
        const related = parse(edge.node);
        if (related && !["CHARACTER", "OTHER"].includes(edge.relationType)) result.push({ ...related, relation: edge.relationType });
      }
  }
  return result;
}
export function matches(index: IndexEntry[], links: Record<string, string>) {
  const lookup = buildLookup(index);
  const local = new Set(index.map((i) => i.id));
  const names = new Set(
    index
      .flatMap((i) => [i.name, i.original ?? ""])
      .map(normaliseTitle)
      .filter(Boolean),
  );
  return (e: TrendEntry) => {
    const choice = links[e.key];
    if (choice === "absent") return {};
    const id = choice && local.has(choice) ? choice : findOwned(e, lookup);
    const related = findRelated(e, lookup);
    return { id, related, uncertain: !id && (!!related || e.titles.some((n) => names.has(normaliseTitle(n)))) };
  };
}

export function asPart(e: Candidate, id?: string): Part {
  return {
    key: e.key,
    id,
    title: e.title,
    type: [e.medium, e.relation?.replaceAll("_", " ")].filter(Boolean).join(" · "),
    optional: /SIDE_STORY|SPIN_OFF|SUMMARY|ALTERNATIVE/.test(e.relation ?? "") || ["OVA", "SPECIAL"].includes(e.medium),
    year: e.year,
    date: e.date,
    entry: { ...e, overview: undefined, backdrop: undefined },
    expected: e.status === "FINISHED" ? e.episodes : undefined,
  };
}
export function taste(
  library: BaseItem[],
  scores: Record<string, { stars: number; seriesId?: string }>,
  feedback: Record<string, { kind: string; genres: string[] }>,
) {
  const weights = new Map<string, number>();
  const boost = (name: string, value: number) => weights.set(name.toLowerCase(), (weights.get(name.toLowerCase()) ?? 0) + value);
  const season = new Map<string, number[]>();
  for (const r of Object.values(scores)) if (r.seriesId) season.set(r.seriesId, [...(season.get(r.seriesId) ?? []), r.stars]);
  for (const item of library) {
    const part = season.get(item.Id);
    const stars = scores[item.Id]?.stars ?? (part?.length ? part.reduce((a, b) => a + b) / part.length : item.UserData?.Rating);
    const strength = stars ? (stars - 6) / 2 : item.UserData?.IsFavorite ? 1 : item.UserData?.Played ? 0.12 : 0;
    for (const g of item.Genres ?? []) boost(g, strength);
    for (const studio of item.Studios ?? []) boost(studio.Name, strength * 0.7);
  }
  for (const v of Object.values(feedback))
    if (v.kind === "Not interested" || v.kind === "More like this") for (const g of v.genres) boost(g, v.kind === "More like this" ? 2 : -1);
  return (e: TrendEntry) => {
    const signals = [...e.genres, ...(e.studio ? [e.studio] : [])]
      .map((name) => ({ name, weight: weights.get(name.toLowerCase()) ?? 0 }))
      .sort((a, b) => b.weight - a.weight);
    const why = signals
      .filter((x) => x.weight > 0)
      .slice(0, 2)
      .map((x) => x.name);
    const score = (e.score ?? 5) / 2 + signals.reduce((n, x) => n + Math.tanh(x.weight / 6), 0) / Math.sqrt(signals.length || 1);
    return { score, why: why.length ? "Matches your taste in " + why.join(" and ") : "Popular in the catalogue" };
  };
}
