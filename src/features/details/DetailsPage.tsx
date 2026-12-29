import { TitleTools } from "@/features/hub/TitleTools";
import { options, useProtected } from "@/features/hub/state";
import { Fragment, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { Link, Navigate, useNavigate, useParams, useSearchParams } from "react-router";
import { useQuery, useQueryClient, type Query } from "@tanstack/react-query";
import { copyIds, rowOf } from "@/api/duplicates";
import { getEpisodes, getItemFull, getSeasons } from "@/api/jellyfin";
import { backdropImage, landscapeImage, posterImage } from "@/api/images";
import { episodeCode, formatRuntime, plainText, progressOf, seasonTotal } from "@/api/format";
import type { BaseItem } from "@/api/types";
import { useArtTone } from "@/components/artTone";
import { Artwork } from "@/components/Artwork";
import { Button } from "@/components/Button";
import { Icon } from "@/components/Icon";
import { MediaCard } from "@/components/MediaCard";
import { EmptyState, ErrorState, Spinner } from "@/components/States";
import { usePageTitle } from "@/platform/pageTitle";
import { seriesPlayTarget } from "@/features/player/playback";
import { shuffleEpisode } from "@/features/player/shuffle";
import type { RateTarget } from "@/features/ratings/logic";
import { useRatings } from "@/features/ratings/prefs";
import { useRateDialog } from "@/features/ratings/RatePrompt";
import { useEpisodeStills } from "@/features/manage/stills";
import { openMenu, type MenuExtra } from "@/features/manage/store";
import { useAuth } from "@/auth/AuthProvider";
import { FillerBadge } from "@/features/filler/FillerBadge";
import { useEpisodeNames, useEpisodeTitle } from "@/features/filler/names";
import { useFillerIds } from "@/features/filler/store";
import { DownloadButton } from "@/features/downloads/DownloadButton";
import { useDownloadDialog } from "@/features/downloads/DownloadDialog";
import { downloadsSupported } from "@/features/downloads/store";
import { PlaylistDetails } from "@/features/playlists/PlaylistDetails";
import { EditionPicker, useEditions } from "./EditionPicker";
import { Hero } from "./Hero";
import { CastRow, collectionQuery, CollectionRow, ExtrasRow, InfoTable, SimilarRow } from "./Sections";
import { SeasonTabs } from "./SeasonTabs";
import { EpisodeJump } from "./EpisodeJump";
import { earlierUnwatched, partHeadings } from "./episodes";
import { LONG_SHOW } from "./jump";
import { useBulkPlayed } from "./useItemActions";
import "./details.css";

export default function DetailsPage() {
  const { id = "" } = useParams();
  const item = useQuery({ queryKey: ["item", id], queryFn: () => getItemFull(id), staleTime: 30_000 });
  const hide = useProtected(item.data);
  const [revealed, reveal] = useState("");
  const shown = hide && revealed !== id ? undefined : item.data;
  usePageTitle(shown && (shown.Type === "Episode" ? `${shown.SeriesName}: ${shown.Name}` : shown.Name));

  if (item.isPending) return <Spinner />;
  if (item.isError)
    return (
      <div className="page">
        <ErrorState error={item.error} onRetry={() => item.refetch()} />
      </div>
    );
  const data = item.data;

  if (hide && revealed !== id)
    return (
      <div className="page hub">
        <h1>
          {data.SeriesName} · {episodeCode(data)}
        </h1>
        <div className="studio-actions">
          <Link className="chip is-active" to={"/play/" + id}>
            Play
          </Link>
          <button className="chip" onClick={() => reveal(id)}>
            Reveal episode details
          </button>
        </div>
        <TitleTools item={data} />
      </div>
    );
  switch (data.Type) {
    case "Series":
      return <SeriesDetails item={data} />;
    case "Season":
      return <Navigate to={`/details/${data.SeriesId}?season=${data.Id}`} replace />;
    case "Episode":
      return <EpisodeDetails item={data} />;
    case "BoxSet":
      return <CollectionDetails item={data} />;
    case "Playlist":
      return <PlaylistDetails key={data.Id} item={data} />;
    case "Person":
      return <Navigate to={`/person/${data.Id}`} replace />;
    default:
      return <MovieDetails item={data} />;
  }
}

/** A title's page, with a cast of its artwork's colour in the background. */
function Tinted({ item, children }: { item: BaseItem; children: ReactNode }) {
  const tone = useArtTone((backdropImage(item) ?? posterImage(item))?.blurHash);
  return (
    <div className={`details ${"--art-tint" in tone ? "is-tinted" : ""}`} style={tone}>
      {children}
    </div>
  );
}

function MovieDetails({ item }: { item: BaseItem }) {
  return (
    <Tinted item={item}>
      <Hero item={item} />
      <div className="details__body">
        <TitleTools item={item} />
        <CollectionRow item={item} />
        <CastRow people={item.People} />
        <ExtrasRow item={item} />
        <SimilarRow item={item} />
        <InfoTable item={item} />
      </div>
    </Tinted>
  );
}

// ---- Series ---------------------------------------------------------------------

function SeriesDetails({ item }: { item: BaseItem }) {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const seasons = useQuery({ queryKey: ["seasons", item.Id], queryFn: () => getSeasons(item.Id).then((r) => r.Items), staleTime: 60_000 });
  const nextUp = useQuery({ queryKey: ["nextup", item.Id], queryFn: () => seriesPlayTarget(item.Id), staleTime: 30_000 });

  // A folder holding another edition of the show (a Blu-ray beside the first release) isn't a season of its own.
  const { editions, seasons: seasonList } = useEditions(item, seasons.data);
  // Up next may be another edition's copy, in a season left out: open its numbered season instead.
  const upNextSeason =
    seasonList.find((s) => s.Id === nextUp.data?.SeasonId)?.Id ??
    (nextUp.data?.ParentIndexNumber !== undefined ? seasonList.find((s) => s.IndexNumber === nextUp.data?.ParentIndexNumber)?.Id : undefined);
  const selectedId = params.get("season") ?? upNextSeason ?? seasonList.find((s) => (s.IndexNumber ?? 0) > 0)?.Id ?? seasonList[0]?.Id;

  const ratings = useRatings();
  const rateDialog = useRateDialog();
  const downloadDialog = useDownloadDialog();
  const queryClient = useQueryClient();
  const bulk = useBulkPlayed();
  const downloadSeason = async (season: BaseItem) => {
    const episodes = await queryClient
      .fetchQuery({ queryKey: ["episodes", item.Id, season.Id], queryFn: () => getEpisodes(item.Id, season.Id).then((r) => r.Items), staleTime: 30_000 })
      .catch(() => [] as BaseItem[]);
    const real = episodes.filter((e) => e.LocationType !== "Virtual");
    if (real.length) downloadDialog.open(real, `${item.Name} · ${season.Name}`);
  };
  // "Go to episode": its season opens, and the list brings it into view once it's there.
  const [goTo, setGoTo] = useState<string>();
  const goToEpisode = (episode: BaseItem) => {
    const season = seasonList.find((s) => s.Id === episode.SeasonId) ?? seasonList.find((s) => s.IndexNumber === episode.ParentIndexNumber);
    if (season && season.Id !== selectedId) setParams({ season: season.Id }, { replace: true, preventScrollReset: true });
    setGoTo(episode.Id);
  };
  const seasonTarget = (s: BaseItem): RateTarget => ({
    id: s.Id,
    name: `${item.Name} · ${s.Name}`,
    type: "Season",
    seriesId: item.Id,
    seasonNumber: s.IndexNumber,
  });
  const selectedSeason = seasonList.find((s) => s.Id === selectedId);
  // Right-clicking a season tab opens the same menu as an episode: edit, refresh, delete…
  // plus what the season buttons do.
  const seasonMenu = (s: BaseItem, e: MouseEvent) => {
    e.preventDefault();
    const extras: MenuExtra[] = [];
    if (downloadsSupported()) extras.push({ id: "download-season", label: "Download season", icon: "download", run: () => downloadSeason(s) });
    if ((s.IndexNumber ?? 0) > 0)
      extras.push({
        id: "rate-season",
        label: ratings.ratings[s.Id] ? "Change season score" : "Rate this season",
        icon: "star",
        run: () => rateDialog.open(seasonTarget(s)),
      });
    openMenu({ ...s, SeriesName: s.SeriesName ?? item.Name }, { x: e.clientX, y: e.clientY }, false, extras);
  };

  const playTarget = nextUp.data ?? null;
  const safeNext = useProtected(playTarget);
  const started = (item.UserData?.PlayedPercentage ?? 0) > 0 || Boolean(playTarget && progressOf(playTarget) > 0);
  const shuffle = async () => {
    const episode = await shuffleEpisode(item.Id).catch(() => null);
    if (episode) navigate(`/play/${episode.Id}?start=0&shuffle=${item.Id}`);
  };

  return (
    <Tinted item={item}>
      <Hero
        item={item}
        seasonCount={seasons.data ? seasonTotal(seasonList) : undefined}
        playTarget={playTarget}
        playLabel={
          playTarget ? `${started ? (progressOf(playTarget) > 0 ? "Resume" : "Continue") : "Play"} ${episodeCode(playTarget).replace(" · ", "")}` : undefined
        }
        extraActions={
          (item.RecursiveItemCount ?? 2) > 1 && (
            <Button variant="icon" size="lg" icon="shuffle" onClick={shuffle} aria-label="Shuffle episodes" title="Shuffle episodes" data-label="Shuffle" />
          )
        }
      >
        <EditionPicker series={item} editions={editions} />
        {playTarget && started && (
          <p className="hero__next">
            <span className="eyebrow">Up next</span> {episodeCode(playTarget)} {!safeNext && playTarget.Name}
          </p>
        )}
      </Hero>

      <div className="details__body">
        <TitleTools item={item} />
        <SeasonScores series={item} seasons={seasonList} onRate={(s) => rateDialog.open(seasonTarget(s))} />
        {seasons.isPending && (
          // Holds the episodes' place, so the cast doesn't jump down when they arrive.
          <section className="seasons" aria-label="Loading episodes" aria-busy="true">
            <span className="seasons__placeholder skeleton" />
            <EpisodeSkeletons />
          </section>
        )}
        {seasons.isError && !seasons.data && (
          <section className="seasons">
            <ErrorState error={seasons.error} title="Couldn't load the episodes" onRetry={() => seasons.refetch()} />
          </section>
        )}
        {seasonList.length > 0 && (
          <section className="seasons">
            <header className="seasons__head">
              <h2 className="row__title">Episodes</h2>
              {(item.RecursiveItemCount ?? 0) >= LONG_SHOW && <EpisodeJump seriesId={item.Id} season={selectedSeason?.IndexNumber} onPick={goToEpisode} />}
              {selectedSeason && (
                <div className="seasons__actions" role="group" aria-label={selectedSeason.Name} data-nav-row>
                  <button
                    className="chip"
                    onClick={() =>
                      bulk.mutate({
                        ids: [selectedSeason.Id],
                        folders: [selectedSeason.Id],
                        what: selectedSeason.Name,
                        value: !selectedSeason.UserData?.Played,
                      })
                    }
                    disabled={bulk.isPending}
                  >
                    <Icon name={selectedSeason.UserData?.Played ? "eye" : "checkAll"} size={15} />
                    {selectedSeason.UserData?.Played ? "Mark unwatched" : "Mark watched"}
                  </button>
                  {downloadsSupported() && (
                    <button className="chip" onClick={() => downloadSeason(selectedSeason)}>
                      <Icon name="download" size={15} />
                      Download
                    </button>
                  )}
                  {(selectedSeason.IndexNumber ?? 0) > 0 && (
                    <button className="chip" onClick={() => rateDialog.open(seasonTarget(selectedSeason))}>
                      <Icon name={ratings.ratings[selectedSeason.Id] ? "star" : "starOutline"} size={15} />
                      {ratings.ratings[selectedSeason.Id] ? "Change score" : "Rate"}
                    </button>
                  )}
                </div>
              )}
            </header>
            <SeasonTabs
              seasons={seasonList}
              selectedId={selectedId}
              scoreOf={(id) => ratings.ratings[id]?.stars}
              onSelect={(id) => {
                setGoTo(undefined);
                setParams({ season: id }, { replace: true, preventScrollReset: true });
              }}
              onMenu={seasonMenu}
            />
            {selectedId && (
              <div id="season-episodes" role="tabpanel" aria-label={selectedSeason?.Name}>
                <EpisodeList
                  seriesId={item.Id}
                  seasonId={selectedId}
                  highlightId={nextUp.data?.Id}
                  seriesIds={item.ProviderIds}
                  goTo={goTo}
                  onArrived={() => setGoTo(undefined)}
                />
              </div>
            )}
          </section>
        )}
        <CastRow people={item.People} />
        <ExtrasRow item={item} />
        <SimilarRow item={item} />
        <InfoTable item={item} />
      </div>
      {rateDialog.dialog}
      {downloadDialog.dialog}
    </Tinted>
  );
}

/** Your series score and a bar per season, once you've rated any of them. */
function SeasonScores({ series, seasons, onRate }: { series: BaseItem; seasons: BaseItem[]; onRate: (season: BaseItem) => void }) {
  const ratings = useRatings();
  const real = seasons.filter((s) => (s.IndexNumber ?? 0) > 0);
  const scored = real.filter((s) => ratings.ratings[s.Id]);
  const own = ratings.ratings[series.Id];
  if (!scored.length) return null;
  const average = scored.reduce((sum, s) => sum + ratings.ratings[s.Id].stars, 0) / scored.length;
  return (
    <section className="season-scores">
      <header className="season-scores__head">
        <h2 className="row__title">Your scores</h2>
        <span className="season-scores__summary">
          {own ? (
            <>
              Series <strong>{own.stars}</strong>/10 ·{" "}
            </>
          ) : null}
          Season average <strong>{average.toFixed(1)}</strong>
        </span>
      </header>
      <div className="season-scores__chart" data-nav-row>
        {real.map((s) => {
          const score = ratings.ratings[s.Id]?.stars;
          return (
            <button key={s.Id} className="season-scores__col" onClick={() => onRate(s)} aria-label={`${s.Name}: ${score ? `${score} out of 10` : "not rated"}`}>
              <span className="season-scores__value">{score ?? "–"}</span>
              <span className="season-scores__track">
                <span className="season-scores__bar" style={{ height: `${(score ?? 0) * 10}%` }} />
              </span>
              <span className="season-scores__label">S{s.IndexNumber}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

/** Stands in for the episodes while they load. */
function EpisodeSkeletons() {
  return (
    <div className="episodes" aria-hidden="true">
      {Array.from({ length: 5 }, (_, i) => (
        <div className="episode" key={i}>
          <span className="episode__thumb skeleton" />
          <div className="episode__text">
            <span className="skeleton" style={{ height: 18, width: "46%" }} />
            <span className="skeleton" style={{ height: 12, width: "28%" }} />
            <span className="skeleton" style={{ height: 12, width: "88%", marginTop: 6 }} />
            <span className="skeleton" style={{ height: 12, width: "72%" }} />
          </div>
        </div>
      ))}
    </div>
  );
}

function EpisodeList({
  seriesId,
  seasonId,
  highlightId,
  seriesIds,
  goTo,
  onArrived,
}: {
  seriesId: string;
  seasonId: string;
  highlightId?: string;
  /** The show's provider ids, to notice when it's been re-identified (its episode stills are fetched again). */
  seriesIds?: Record<string, string>;
  /** An episode asked for: scrolled to, and given the focus, once it's in the list. */
  goTo?: string;
  onArrived?: () => void;
}) {
  const navigate = useNavigate();
  const { isAdmin } = useAuth();
  const qc = useQueryClient();
  const bulk = useBulkPlayed();
  // After marking one episode watched: offer to mark the unwatched ones before it too.
  const [offer, setOffer] = useState<{ episodeId: string; ids: string[]; count: number } | null>(null);
  const episodes = useQuery({
    queryKey: ["episodes", seriesId, seasonId],
    queryFn: () => getEpisodes(seriesId, seasonId).then((r) => r.Items),
    staleTime: 30_000,
    // Changing season keeps the last one on screen, dimmed, rather than collapsing the page
    // to a spinner. Only this show's: another show's episodes are never a stand-in.
    placeholderData: (previous: BaseItem[] | undefined, from: Query<BaseItem[]> | undefined) => (from?.queryKey[1] === seriesId ? previous : undefined),
  });
  const filler = useFillerIds(seriesId);
  const names = useEpisodeNames(seriesId);
  const protect = options.use().spoilers;
  const [reveals, setReveals] = useState<string[]>([]);
  const stills = useEpisodeStills(seriesId, episodes.data, seriesIds);

  const [found, setFound] = useState<string>();
  const arrived = useRef(onArrived);
  arrived.current = onArrived;
  const wanted = goTo && !episodes.isPlaceholderData ? rowOf(episodes.data ?? [], goTo)?.Id : undefined;
  useEffect(() => {
    if (!wanted) return;
    const row = document.getElementById(`ep-${wanted}`);
    if (!row) return;
    row.scrollIntoView({ block: "center", behavior: "instant" });
    row.querySelector<HTMLElement>("[data-nav-entry]")?.focus({ preventScroll: true });
    setFound(wanted);
    arrived.current?.();
  }, [wanted]);

  const toggleEpisode = async (ep: BaseItem) => {
    const value = !ep.UserData?.Played;
    // Every copy of the episode, so a hidden duplicate doesn't stay "next".
    bulk.mutate({ ids: copyIds(ep), value });
    setOffer(null);
    if (!value) return;
    const all = await qc
      .fetchQuery({ queryKey: ["episodes", seriesId, "all"], queryFn: () => getEpisodes(seriesId).then((r) => r.Items), staleTime: 60_000 })
      .catch(() => [] as BaseItem[]);
    const earlier = earlierUnwatched(all, ep.Id);
    if (earlier.length) setOffer({ episodeId: ep.Id, ids: earlier.flatMap(copyIds), count: earlier.length });
  };

  if (episodes.isPending) return <EpisodeSkeletons />;
  if (episodes.isError && !episodes.data) return <ErrorState error={episodes.error} title="Couldn't load the episodes" onRetry={() => episodes.refetch()} />;
  if (!episodes.data?.length) return <p className="muted">No episodes in this season.</p>;
  const headings = partHeadings(episodes.data);

  return (
    <>
      {stills.left > 0 && (
        <p className="episodes__status" role="status">
          Getting episode pictures from TheMovieDb… {stills.total - stills.left} of {stills.total}
        </p>
      )}
      <ol className={`episodes ${episodes.isPlaceholderData ? "is-stale" : ""}`} inert={episodes.isPlaceholderData} data-nav-list>
        {episodes.data.map((ep) => {
          const progress = progressOf(ep);
          const played = ep.UserData?.Played;
          const hidden = protect && !played && !progress && !reveals.includes(ep.Id);
          const heading = headings.get(ep.Id);
          return (
            <Fragment key={ep.Id}>
              {heading && (
                <li className="episodes__part">
                  <h3>{heading}</h3>
                </li>
              )}
              <li
                id={`ep-${ep.Id}`}
                className={`episode ${ep.Id === highlightId ? "is-next" : ""} ${ep.Id === found ? "is-found" : ""}`}
                data-nav-item
                onContextMenu={(e) => {
                  e.preventDefault();
                  openMenu(ep, { x: e.clientX, y: e.clientY });
                }}
              >
                <button
                  className="episode__thumb"
                  onClick={() => navigate(`/play/${ep.Id}`)}
                  aria-label={hidden ? "Play " + episodeCode(ep) : "Play " + ep.Name}
                  data-nav-entry
                >
                  <Artwork image={hidden ? null : landscapeImage(ep, 480)} alt="" />
                  <span className="episode__play">
                    <Icon name="play" size={20} />
                  </span>
                  {progress > 0 && progress < 100 && (
                    <span className="card__progress">
                      <span style={{ width: `${progress}%` }} />
                    </span>
                  )}
                </button>
                <div className="episode__text">
                  <div className="episode__head">
                    <Link to={`/details/${ep.Id}`} className="episode__title">
                      <span className="episode__num">{ep.IndexNumber ?? "–"}</span>
                      {hidden ? "Unwatched episode" : (names.get(ep.Id) ?? ep.Name)}
                      {filler.has(ep.Id) && <FillerBadge />}
                    </Link>
                    <span className="episode__download">
                      <DownloadButton item={ep} size="sm" />
                    </span>
                    <button
                      className={`episode__watched ${played ? "is-on" : ""}`}
                      onClick={() => toggleEpisode(ep)}
                      aria-label={played ? "Mark unwatched" : "Mark watched"}
                      title={played ? "Watched" : "Mark watched"}
                    >
                      <Icon name="check" size={15} />
                    </button>
                  </div>
                  <div className="episode__meta">
                    {[
                      formatRuntime(ep.RunTimeTicks),
                      ep.PremiereDate ? new Date(ep.PremiereDate).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : null,
                    ]
                      .filter(Boolean)
                      .join("  ·  ")}
                    {isAdmin && ep.Copies && (
                      <span
                        className="episode__copies"
                        title={`This episode is in the library ${ep.Copies.length + 1} times. Shown here: ${ep.MediaSources?.[0]?.Path ?? "this copy"}. Also: ${ep.Copies.map((c) => c.Path ?? c.Id).join(", ")}`}
                      >
                        {ep.Copies.length + 1} copies
                      </span>
                    )}
                  </div>
                  {hidden ? (
                    <button className="link-button" onClick={() => setReveals([...reveals, ep.Id])}>
                      Reveal details
                    </button>
                  ) : (
                    ep.Overview && <p className="episode__overview">{plainText(ep.Overview)}</p>
                  )}
                  {offer?.episodeId === ep.Id && (
                    <div className="episode__offer" role="status">
                      <span>Mark the {offer.count === 1 ? "earlier episode" : `${offer.count} earlier episodes`} watched too?</span>
                      <div className="episode__offer-actions">
                        <Button
                          variant="primary"
                          size="sm"
                          icon="checkAll"
                          disabled={bulk.isPending}
                          onClick={() => bulk.mutate({ ids: offer.ids, value: true }, { onSettled: () => setOffer(null) })}
                        >
                          Mark watched
                        </Button>
                        <Button variant="ghost" size="sm" onClick={() => setOffer(null)}>
                          No thanks
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              </li>
            </Fragment>
          );
        })}
      </ol>
    </>
  );
}

// ---- Episode --------------------------------------------------------------------

function EpisodeDetails({ item }: { item: BaseItem }) {
  const navigate = useNavigate();
  const filler = useFillerIds(item.SeriesId);
  const title = useEpisodeTitle(item) ?? item.Name;
  const all = useQuery({
    queryKey: ["episodes", item.SeriesId, "all"],
    queryFn: () => getEpisodes(item.SeriesId!).then((r) => r.Items),
    enabled: Boolean(item.SeriesId),
    staleTime: 60_000,
  });
  const { prev, next } = useMemo(() => {
    const list = all.data ?? [];
    // The list may show another copy of this episode.
    const i = list.indexOf(rowOf(list, item.Id)!);
    return { prev: i > 0 ? list[i - 1] : null, next: i >= 0 && i < list.length - 1 ? list[i + 1] : null };
  }, [all.data, item.Id]);

  return (
    <Tinted item={item}>
      <Hero
        item={title === item.Name ? item : { ...item, Name: title }}
        showPoster={false}
        eyebrow={
          <>
            <Link to={`/details/${item.SeriesId}`} className="link">
              {item.SeriesName}
            </Link>
            {"  ·  "}
            {episodeCode(item)}
            {filler.has(item.Id) && <FillerBadge />}
          </>
        }
        extraActions={
          <>
            {prev && (
              <Button
                variant="icon"
                size="lg"
                icon="skipPrev"
                onClick={() => navigate(`/details/${prev.Id}`)}
                aria-label={`Previous episode: ${prev.Name}`}
                title="Previous episode"
                data-label="Previous"
              />
            )}
            {next && (
              <Button
                variant="icon"
                size="lg"
                icon="skipNext"
                onClick={() => navigate(`/details/${next.Id}`)}
                aria-label="Next episode"
                title="Next episode"
                data-label="Next"
              />
            )}
          </>
        }
      />
      <div className="details__body">
        <TitleTools item={item} />
        <CastRow people={item.People?.filter((p) => p.Type === "GuestStar" || p.Type === "Director" || p.Type === "Writer")} title="Guest Stars & Crew" />
        {item.SeasonId && item.SeriesId && (
          <section className="seasons">
            <h2 className="row__title seasons__heading">{item.SeasonName}</h2>
            <EpisodeList seriesId={item.SeriesId} seasonId={item.SeasonId} highlightId={item.Id} />
          </section>
        )}
        <InfoTable item={item} />
      </div>
    </Tinted>
  );
}

// ---- Collection -----------------------------------------------------------------

function CollectionDetails({ item }: { item: BaseItem }) {
  const children = useQuery(collectionQuery(item.Id));
  const firstUnwatched = children.data?.find((c) => !c.UserData?.Played) ?? children.data?.[0] ?? null;
  return (
    <Tinted item={item}>
      <Hero item={item} playTarget={firstUnwatched} playLabel={firstUnwatched ? `Play ${firstUnwatched.Name}` : undefined} eyebrow="Collection" />
      <div className="details__body details__body--padded">
        <h2 className="row__title">{children.data ? `${children.data.length} ${children.data.length === 1 ? "title" : "titles"}` : "Titles"}</h2>
        {children.isPending ? (
          <Spinner />
        ) : children.isError ? (
          <ErrorState error={children.error} title="Couldn't load this collection" onRetry={() => children.refetch()} />
        ) : !children.data.length ? (
          <EmptyState title="Nothing in this collection" body="Its titles may have left the library." />
        ) : (
          <div className="grid">
            {children.data.map((c) => (
              <MediaCard key={c.Id} item={c} />
            ))}
          </div>
        )}
      </div>
    </Tinted>
  );
}
