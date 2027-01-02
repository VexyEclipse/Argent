import { useSyncExternalStore } from "react";
import { Link } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { hasCopies, subscribeCopies } from "@/api/duplicates";
import { CARD_FIELDS, getEpisodes, getItems, getLocalTrailers, getSpecialFeatures } from "@/api/jellyfin";
import { pathOf } from "@/api/fileNames";
import { formatRuntime, joinDots, trackTitle } from "@/api/format";
import { personImage } from "@/api/images";
import type { BaseItem, BaseItemPerson, MediaStream } from "@/api/types";
import { useAuth } from "@/auth/AuthProvider";
import { MediaCard } from "@/components/MediaCard";
import { Row } from "@/components/Row";
import { fetchSimilar } from "@/features/recommendations/similar";

export function CastRow({ people, title = "Cast & Crew" }: { people?: BaseItemPerson[]; title?: string }) {
  if (!people?.length) return null;
  // Directors and writers lead, then cast in billing order.
  const crew = people.filter((p) => p.Type === "Director" || p.Type === "Writer");
  const cast = people.filter((p) => p.Type === "Actor" || p.Type === "GuestStar");
  const ordered = [...crew, ...cast].slice(0, 40);
  return (
    <Row title={title} className="row--people">
      {ordered.map((p, i) => {
        const img = personImage(p, 240);
        return (
          <div className="person" key={`${p.Id}-${p.Type}-${i}`}>
            <Link to={`/person/${p.Id}`} className="person__link">
              <div className="person__photo">
                {img ? (
                  <img src={img} alt="" loading="lazy" />
                ) : (
                  <span>
                    {p.Name.split(" ")
                      .map((s) => s[0])
                      .slice(0, 2)
                      .join("")}
                  </span>
                )}
              </div>
              <span className="person__name">{p.Name}</span>
              <span className="person__role">{p.Type === "Actor" || p.Type === "GuestStar" ? p.Role || "Actor" : p.Type}</span>
            </Link>
          </div>
        );
      })}
    </Row>
  );
}

export function SimilarRow({ item }: { item: BaseItem }) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const similar = useQuery({
    queryKey: ["similar", item.Id],
    queryFn: () => fetchSimilar(queryClient, user!.Id, item.Id, 36),
    enabled: Boolean(user),
    staleTime: 30 * 60_000,
  });
  // The rest of a film's series is as like it as anything gets, but has a row of its own.
  const { titles: series } = useCollection(item);
  const rest = similar.data?.filter((i) => !series?.some((t) => t.Id === i.Id)).slice(0, 18);
  if (!similar.isPending && !rest?.length) return null;
  return (
    <Row title="More Like This" loading={similar.isPending}>
      {rest?.map((i) => (
        <MediaCard key={i.Id} item={i} />
      ))}
    </Row>
  );
}

const EXTRA_LABELS: Record<string, string> = {
  Trailer: "Trailer",
  BehindTheScenes: "Behind the scenes",
  DeletedScene: "Deleted scene",
  Featurette: "Featurette",
  Interview: "Interview",
  Scene: "Scene",
  Sample: "Sample",
  Clip: "Clip",
  ThemeVideo: "Theme video",
  Short: "Short",
  Unknown: "Extra",
};

/** A clip kept among a show's episodes, called by its file ("ED 02"): the title it has is the episode's. */
function clipCard(clip: BaseItem): BaseItem {
  const file = (pathOf(clip)?.split(/[\\/]/).pop() ?? clip.Name).replace(/\.[a-z0-9]{2,4}$/i, "");
  const name = file
    .replace(/^\[[^\]]*\]\s*/, "")
    .replace(/\s*[[(][^\])]*[\])]/g, "")
    .replace(/_/g, " ")
    .trim();
  return { ...clip, Name: name || file, Type: "Video", ExtraType: /sample/i.test(file) ? "Sample" : "Clip", SeriesName: undefined, UserData: undefined };
}

/** Samples, creditless openings and the like that Jellyfin counts as a show's episodes. */
function useClips(item: BaseItem): BaseItem[] {
  const known = useSyncExternalStore(subscribeCopies, () => item.Type === "Series" && hasCopies(item.Id));
  const episodes = useQuery({
    queryKey: ["episodes", item.Id, "all"],
    queryFn: () => getEpisodes(item.Id).then((r) => r.Items),
    enabled: known,
    staleTime: 60_000,
  });
  return (known && episodes.data?.flatMap((e) => e.Clips ?? []).map(clipCard)) || [];
}

/** Local trailers, special features (behind the scenes, deleted scenes…), and a show's clips. */
export function ExtrasRow({ item }: { item: BaseItem }) {
  const clips = useClips(item);
  const hasTrailers = (item.LocalTrailerCount ?? 0) > 0;
  const extras = useQuery({
    queryKey: ["extras", item.Id],
    queryFn: async () => {
      const [trailers, features] = await Promise.all([
        hasTrailers ? getLocalTrailers(item.Id).catch(() => []) : Promise.resolve([]),
        getSpecialFeatures(item.Id).catch(() => []),
      ]);
      return [...trailers.map((t) => ({ ...t, ExtraType: t.ExtraType ?? "Trailer" })), ...features];
    },
    staleTime: 30 * 60_000,
  });
  if (!extras.data?.length && !clips.length) return null;
  return (
    <Row title="Extras" variant="landscape">
      {[...(extras.data ?? []), ...clips].map((x) => (
        <MediaCard
          key={x.Id}
          item={x}
          variant="landscape"
          playOnClick
          playQuery={clips.includes(x) ? "clip=1" : undefined}
          subtitle={joinDots([EXTRA_LABELS[x.ExtraType ?? ""] ?? "Extra", formatRuntime(x.RunTimeTicks)])}
        />
      ))}
    </Row>
  );
}

/** A collection's titles, oldest first. */
export const collectionQuery = (id: string) => ({
  queryKey: ["collection", id],
  queryFn: () =>
    getItems({ parentId: id, sortBy: ["PremiereDate", "ProductionYear", "SortName"], sortOrder: "Ascending", fields: CARD_FIELDS }).then((r) => r.Items),
  staleTime: 60_000,
});

/** The collection a film belongs to, and its films. Jellyfin can't be asked directly; TheMovieDb's collection id is on both. */
function useCollection(item: BaseItem) {
  const tmdb = item.ProviderIds?.TmdbCollection;
  const boxes = useQuery({
    queryKey: ["boxsets"],
    queryFn: () => getItems({ includeItemTypes: ["BoxSet"], recursive: true, fields: ["ProviderIds"], enableTotalRecordCount: false }).then((r) => r.Items),
    enabled: Boolean(tmdb),
    staleTime: 10 * 60_000,
  });
  const box = tmdb ? boxes.data?.find((b) => b.ProviderIds?.Tmdb === tmdb || b.ProviderIds?.TmdbCollection === tmdb) : undefined;
  const titles = useQuery({ ...collectionQuery(box?.Id ?? ""), enabled: Boolean(box) });
  return { box, titles: titles.data };
}

/** The rest of the collection a film belongs to. */
export function CollectionRow({ item }: { item: BaseItem }) {
  const { box, titles } = useCollection(item);
  if (!box || !titles?.some((t) => t.Id !== item.Id)) return null;
  return (
    <Row title={box.Name} seeAllTo={`/details/${box.Id}`}>
      {titles.map((t) => (
        <MediaCard key={t.Id} item={t} caption={t.Id === item.Id ? "This movie" : undefined} />
      ))}
    </Row>
  );
}

const streamLabel = (s: MediaStream) => trackTitle(s);

export function InfoTable({ item }: { item: BaseItem }) {
  const directors = item.People?.filter((p) => p.Type === "Director") ?? [];
  const writers = item.People?.filter((p) => p.Type === "Writer") ?? [];
  const source = item.MediaSources?.[0];
  const streams = source?.MediaStreams ?? item.MediaStreams ?? [];
  const video = streams.find((s) => s.Type === "Video");
  const audio = streams.filter((s) => s.Type === "Audio");
  const subs = streams.filter((s) => s.Type === "Subtitle");

  const rows: [string, React.ReactNode][] = [];
  if (directors.length)
    rows.push([directors.length > 1 ? "Directors" : "Director", directors.map((d, i) => <PersonLink key={d.Id} p={d} last={i === directors.length - 1} />)]);
  if (writers.length)
    rows.push([writers.length > 1 ? "Writers" : "Writer", writers.map((d, i) => <PersonLink key={d.Id} p={d} last={i === writers.length - 1} />)]);
  if (item.Studios?.length)
    rows.push([
      item.Studios.length > 1 ? "Studios" : "Studio",
      item.Studios.map((s, i) => (
        <span key={s.Id}>
          <Link to={`/studio/${s.Id}`} className="link">
            {s.Name}
          </Link>
          {i < item.Studios!.length - 1 ? ", " : ""}
        </span>
      )),
    ]);
  if (item.PremiereDate) rows.push(["Released", new Date(item.PremiereDate).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" })]);
  if (video) rows.push(["Video", video.DisplayTitle || `${video.Width}×${video.Height} ${video.Codec?.toUpperCase() ?? ""}`]);
  if (audio.length) rows.push(["Audio", audio.slice(0, 4).map(streamLabel).join(", ") + (audio.length > 4 ? ` +${audio.length - 4}` : "")]);
  if (subs.length)
    rows.push([
      "Subtitles",
      subs
        .slice(0, 6)
        .map((s) => s.Language || s.DisplayTitle || "Unknown")
        .join(", ") + (subs.length > 6 ? ` +${subs.length - 6}` : ""),
    ]);
  if (item.ExternalUrls?.length)
    rows.push([
      "Links",
      item.ExternalUrls.map((u, i) => (
        <span key={u.Url}>
          <a href={u.Url} target="_blank" rel="noreferrer" className="link">
            {u.Name}
          </a>
          {i < item.ExternalUrls!.length - 1 ? ", " : ""}
        </span>
      )),
    ]);
  if (!rows.length) return null;

  return (
    <section className="info">
      <h2 className="row__title">Details</h2>
      <dl className="info__table">
        {rows.map(([k, v]) => (
          <div className="info__row" key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function PersonLink({ p, last }: { p: BaseItemPerson; last: boolean }) {
  return (
    <>
      <Link to={`/person/${p.Id}`} className="link">
        {p.Name}
      </Link>
      {last ? "" : ", "}
    </>
  );
}
