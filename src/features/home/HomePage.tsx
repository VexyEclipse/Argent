import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { episodeKey } from "@/api/duplicates";
import { eachFilmOnce, useFilmGroups } from "@/api/filmCopies";
import { formatRuntime, joinDots } from "@/api/format";
import { editionSettingsOf } from "@/api/editionSettings";
import { CARD_FIELDS, getItems, getNextUp, getResume } from "@/api/jellyfin";
import type { BaseItem } from "@/api/types";
import { useAuth } from "@/auth/AuthProvider";
import { Icon } from "@/components/Icon";
import { MediaCard } from "@/components/MediaCard";
import { showToast } from "@/components/Toast";
import { PinnedShelves } from "@/features/search/Shelves";
import { Row } from "@/components/Row";
import { MediaBar } from "@/features/mediabar/MediaBar";
import { useRecommendations, type UiPick } from "@/features/recommendations/useRecommendations";
import { recordImpressions, recordOpen } from "@/features/recommendations/feedback";
import { useSeen } from "@/features/recommendations/useSeen";
import { useLibraryGroups } from "@/api/libraries";
import { interleave } from "@/features/mediabar/logic";
import { useComingUp } from "@/features/upcoming/useComingUp";
import { isFinished, useWatchlistItems } from "@/features/watchlist/useWatchlistItems";
import { pickSomething } from "@/features/player/shuffle";
import { TopTenRow } from "@/features/trending/TopTenRow";
import { TvSpotlight } from "@/features/previews/Previews";
import { usePageTitle } from "@/platform/pageTitle";
import { GenreRow } from "./GenreRow";
import { canLead, LeadCard } from "./LeadCard";
import { clearResumePoint, useHiddenNextUp } from "./hidden";
import { useHomeRows } from "./useHomeRows";
import type { HomeRowId } from "./rowOrder";
import "./home.css";
import "./homeRows.css";

const ROW_IMAGES = ["Primary", "Backdrop", "Thumb", "Logo"];

/** `unwatched` leaves out what you've seen (the account's "Hide watched items in Recently Added"). */
function useRecentlyAdded(unwatched: boolean, enabled: boolean) {
  const isPlayed = unwatched ? false : undefined;
  return useQuery({
    enabled,
    queryKey: ["home", "recent", unwatched],
    queryFn: async () => {
      const [movies, series] = await Promise.all([
        getItems({
          isPlayed,
          includeItemTypes: ["Movie"],
          recursive: true,
          sortBy: ["DateCreated"],
          sortOrder: "Descending",
          limit: 20,
          fields: [...CARD_FIELDS, "DateCreated"],
          enableImageTypes: ROW_IMAGES,
        }),
        getItems({
          isPlayed,
          includeItemTypes: ["Series"],
          recursive: true,
          sortBy: ["DateLastContentAdded"],
          sortOrder: "Descending",
          limit: 20,
          fields: [...CARD_FIELDS, "DateCreated", "DateLastMediaAdded"],
          enableImageTypes: ROW_IMAGES,
        }),
      ]);
      const when = (i: BaseItem & { DateLastMediaAdded?: string }) => Date.parse(i.DateLastMediaAdded || i.DateCreated || "") || 0;
      return [...movies.Items, ...series.Items].sort((a, b) => when(b) - when(a)).slice(0, 24);
    },
    staleTime: 5 * 60_000,
  });
}

/**
 * A shelf from the user's libraries: unwatched first, shuffled once per cache lifetime
 * so it changes between visits. `parents` limits it to specific libraries (merged
 * round-robin); null means every library.
 */
function useLibraryRow(key: string, types: string[], parents: string[] | null, enabled = true) {
  return useQuery({
    queryKey: ["home", "library", key, parents],
    queryFn: async () => {
      const query = {
        includeItemTypes: types,
        recursive: true,
        sortBy: ["IsUnplayed", "Random"],
        sortOrder: "Descending",
        limit: 24,
        fields: CARD_FIELDS,
        enableImageTypes: ROW_IMAGES,
      };
      if (!parents) return (await getItems(query)).Items;
      const pages = await Promise.all(parents.map((parentId) => getItems({ ...query, parentId }).then((r) => r.Items)));
      return interleave(pages, 24);
    },
    enabled,
    staleTime: 15 * 60_000,
  });
}

function useCollections(enabled: boolean) {
  return useQuery({
    enabled,
    queryKey: ["home", "collections"],
    queryFn: () =>
      getItems({
        includeItemTypes: ["BoxSet"],
        recursive: true,
        sortBy: ["DateLastContentAdded", "SortName"],
        sortOrder: "Descending",
        limit: 20,
        fields: CARD_FIELDS,
        enableImageTypes: ROW_IMAGES,
      }).then((r) => r.Items),
    staleTime: 10 * 60_000,
  });
}

/** "42m left": what's still to watch of something started. */
function timeLeft(item: BaseItem): string | undefined {
  const left = formatRuntime((item.RunTimeTicks ?? 0) - (item.UserData?.PlaybackPositionTicks ?? 0));
  return left ? `${left} left` : undefined;
}

/** The rows built along with the page: more than can show under the hero on any screen. */
const FIRST_ROWS = 2;
/** How long the next row waits for a frame before going ahead without one (nothing is drawn while the app is hidden). */
const FRAME_LIMIT_MS = 250;

/** Runs `fn` once the next frame has been drawn. Returns a way to call it off. */
function afterNextFrame(fn: () => void) {
  let timer = 0;
  const frame = requestAnimationFrame(() => {
    window.clearTimeout(limit);
    timer = window.setTimeout(fn);
  });
  const limit = window.setTimeout(() => {
    cancelAnimationFrame(frame);
    fn();
  }, FRAME_LIMIT_MS);
  return () => {
    cancelAnimationFrame(frame);
    window.clearTimeout(timer);
    window.clearTimeout(limit);
  };
}

/**
 * Home's rows. The page arrives with its first screen, and the rest are built straight
 * after, one between each frame: a dozen rows nobody can see yet would otherwise hold up
 * getting here. Each waits for a frame, so the first never runs ahead of the page being
 * shown, and none of them stalls what's moving on screen.
 */
function Rows({ children }: { children: ReactNode[] }) {
  const [built, setBuilt] = useState(FIRST_ROWS);
  const total = children.length;
  useEffect(() => {
    if (built >= total) return;
    return afterNextFrame(() => setBuilt((n) => n + 1));
  }, [built, total]);
  return children.slice(0, built);
}

export function HomePage() {
  usePageTitle("Home");
  const { user } = useAuth();
  const [ambient, setAmbient] = useState<string | null>(null);
  const { order, isShown } = useHomeRows();
  const resume = useQuery({ enabled: isShown("continue"), queryKey: ["home", "resume"], queryFn: () => getResume(20).then((r) => r.Items), staleTime: 30_000 });
  const nextUp = useQuery({
    enabled: isShown("continue"),
    queryKey: ["home", "nextup"],
    queryFn: () => getNextUp({ limit: 20 }).then((r) => r.Items),
    staleTime: 30_000,
  });
  const recent = useRecentlyAdded(Boolean(user?.Configuration?.HidePlayedInLatest), isShown("recent"));
  const groups = useLibraryGroups();
  const hasAnime = groups.anime.length > 0;
  const movies = useLibraryRow("movies", ["Movie"], null, isShown("movies"));
  // With an anime library present, Series means the other TV libraries.
  const series = useLibraryRow("series", ["Series"], hasAnime ? groups.series.map((l) => l.Id) : null, !groups.isPending && isShown("series"));
  const anime = useLibraryRow(
    "anime",
    ["Series", "Movie"],
    groups.anime.map((l) => l.Id),
    hasAnime && isShown("anime"),
  );
  const collections = useCollections(isShown("collections"));
  const recs = useRecommendations(order.some((id) => isShown(id) && /^(personal-|recommended|discover|genres)/.test(id)));
  const comingUp = useComingUp(isShown("coming-up"));
  const watchlist = useWatchlistItems(isShown("watchlist"));
  const watchlistToWatch = useMemo(() => (watchlist.data ?? []).filter((i) => !isFinished(i)).slice(0, 24), [watchlist.data]);

  // Which recommendations were really looked at, to rotate stale ones out.
  const seenRef = useSeen((ids) => user && recordImpressions(user.Id, ids), recs.day);
  const onOpen = useCallback((item: BaseItem) => user && recordOpen(user.Id, item.Id), [user]);

  // Continue Watching and Next Up overlap for shows mid-episode; keep each once. An episode
  // in the library twice (a Blu-ray beside the first release) counts as one: Next Up can
  // offer the copy you haven't started of the episode you're partway through.
  const hiddenNextUp = useHiddenNextUp();
  const nextUpItems = useMemo(() => {
    const resumed = resume.data ?? [];
    const resumeIds = new Set(resumed.map((i) => i.Id));
    const keyOf = (i: BaseItem) => (i.SeriesId ? episodeKey(i, editionSettingsOf(i.SeriesId)) : null);
    const resumeEpisodes = new Set(resumed.map(keyOf).filter(Boolean));
    return (nextUp.data ?? []).filter((i) => !resumeIds.has(i.Id) && !resumeEpisodes.has(keyOf(i)) && !hiddenNextUp.isHidden(i));
  }, [resume.data, nextUp.data, hiddenNextUp]);

  // "Remove from row": Continue Watching forgets the resume point on the server; an
  // episode's show also leaves Next Up until you watch more of it.
  const queryClient = useQueryClient();
  const removeFromResume = useCallback(
    async (item: BaseItem) => {
      queryClient.setQueryData<BaseItem[]>(["home", "resume"], (list) => list?.filter((i) => i.Id !== item.Id));
      if (item.Type === "Episode") hiddenNextUp.hide(item);
      try {
        const undo = await clearResumePoint(item);
        showToast(`Removed ${item.Type === "Episode" ? (item.SeriesName ?? item.Name) : item.Name} from Continue Watching`, {
          label: "Undo",
          run: async () => {
            if (item.Type === "Episode") hiddenNextUp.unhide(item);
            await undo().catch(() => {});
            queryClient.invalidateQueries({ queryKey: ["home", "resume"] });
          },
        });
      } catch {
        showToast("Couldn't reach the server. Try again.");
        if (item.Type === "Episode") hiddenNextUp.unhide(item);
        queryClient.invalidateQueries({ queryKey: ["home", "resume"] });
      }
    },
    [queryClient, hiddenNextUp],
  );
  const removeFromNextUp = useCallback(
    (item: BaseItem) => {
      hiddenNextUp.hide(item);
      showToast(`Removed ${item.SeriesName ?? item.Name} from Continue Watching`, { label: "Undo", run: () => hiddenNextUp.unhide(item) });
    },
    [hiddenNextUp],
  );

  // "Play something": straight into a title picked from your recommendations.
  const navigate = useNavigate();
  const lastPick = useRef<string>(undefined);
  const playSomething = () => {
    const pick = pickSomething(
      (recs.data?.recommended ?? []).map((p) => p.item),
      lastPick.current,
    );
    if (!pick) return;
    lastPick.current = pick.Id;
    showToast(`Playing ${pick.Name}`);
    navigate(`/play/${pick.Id}`);
  };

  const personal = recs.data?.sections ?? [];
  const renderPersonal = (index: number) => {
    const section = personal[index];
    if (!section) return null;
    const lead = canLead(section.about) ? section.about : undefined;
    return (
      <Row key={section.id} title={section.title} eyebrow={section.eyebrow} quiet={Boolean(lead)} className={lead ? "row--led" : undefined}>
        {lead && <LeadCard key="lead" item={lead} eyebrow={section.eyebrow} />}
        {section.items.map((p) => (
          <PickCard key={p.item.Id} pick={p} onOpen={onOpen} />
        ))}
      </Row>
    );
  };

  const ambientRef = useRef(setAmbient);
  ambientRef.current = setAmbient;
  const onBackdropChange = useCallback((url: string | null) => ambientRef.current(url), []);

  // Films kept twice show once, as soon as something has loaded the library's list (Top 10 does).
  const films = useFilmGroups(false);
  const once = (items: BaseItem[] | undefined) => eachFilmOnce(items ?? [], films);

  const started = resume.data ?? [];
  const waiting = resume.isPending || (!started.length && nextUp.isPending);

  // Every row. The ones with nothing to show drop out.
  const rowFor: Record<HomeRowId, ReactNode> = {
    // What you left part-way, then the next episode of everything else you're watching.
    continue: (waiting || started.length + nextUpItems.length > 0) && (
      <Row key="continue" title="Continue Watching" variant="landscape" loading={waiting}>
        {[
          ...started.map((item) => (
            <MediaCard
              key={item.Id}
              item={item}
              variant="landscape"
              caption={timeLeft(item)}
              playOnClick
              noPreview
              onDismiss={removeFromResume}
              dismissLabel="Remove from Continue Watching"
            />
          )),
          ...nextUpItems.map((item) => (
            <MediaCard
              key={item.Id}
              item={item}
              variant="landscape"
              caption={joinDots(["Next episode", formatRuntime(item.RunTimeTicks)])}
              playOnClick
              noPreview
              onDismiss={removeFromNextUp}
              dismissLabel="Remove from Continue Watching"
            />
          )),
        ]}
      </Row>
    ),

    watchlist: watchlistToWatch.length > 0 && (
      <Row key="watchlist" title="Your Watchlist" seeAllTo="/watchlist">
        {watchlistToWatch.map((item) => (
          <MediaCard key={item.Id} item={item} />
        ))}
      </Row>
    ),

    recommended: (recs.isLoading || (recs.data?.recommended.length ?? 0) > 0) && (
      <Row
        key="recommended"
        title="Recommended For You"
        eyebrow={recs.data && !recs.data.personalised ? "Start watching to personalise" : "For " + (user?.Name ?? "you")}
        loading={recs.isLoading}
        className="row--feature"
        actions={
          (recs.data?.recommended.length ?? 0) > 0 && (
            <button className="chip" onClick={playSomething} title="Start a title picked for you">
              <Icon name="shuffle" size={16} /> Play something
            </button>
          )
        }
      >
        {recs.data?.recommended.map((p) => (
          <PickCard key={p.item.Id} pick={p} onOpen={onOpen} onDismiss={(i) => recs.dismiss(i.Id)} seenRef={seenRef} showReason />
        ))}
      </Row>
    ),

    recent: (recent.isPending || (recent.data?.length ?? 0) > 0) && (
      <Row key="recent" title="Recently Added" loading={recent.isPending}>
        {once(recent.data).map((item) => (
          <MediaCard key={item.Id} item={item} />
        ))}
      </Row>
    ),

    "top-ten": <TopTenRow key="top-ten" />,

    "coming-up": comingUp.cards.length > 0 && (
      <Row key="coming-up" title="Coming Up" className="row--dated">
        {comingUp.cards.map((c) => (
          <MediaCard key={c.key} item={c.item} caption={c.when} subtitle={c.what} noPlay={c.external} remind />
        ))}
      </Row>
    ),

    "personal-1": renderPersonal(0),

    anime: hasAnime && (anime.isPending || (anime.data?.length ?? 0) > 0) && (
      <Row key="anime" title="Your Anime" seeAllTo="/anime" loading={anime.isPending} className="row--shelf">
        {anime.data?.map((item) => (
          <MediaCard key={item.Id} item={item} />
        ))}
      </Row>
    ),

    series: (series.isPending || (series.data?.length ?? 0) > 0) && (
      <Row key="series" title="Your Series" seeAllTo="/series" loading={series.isPending} className="row--shelf">
        {series.data?.map((item) => (
          <MediaCard key={item.Id} item={item} />
        ))}
      </Row>
    ),

    movies: (movies.isPending || (movies.data?.length ?? 0) > 0) && (
      <Row key="movies" title="Your Movies" seeAllTo="/movies" loading={movies.isPending} className="row--shelf">
        {once(movies.data).map((item) => (
          <MediaCard key={item.Id} item={item} />
        ))}
      </Row>
    ),

    "personal-2": renderPersonal(1),

    collections: (collections.data?.length ?? 0) > 0 && (
      <Row key="collections" title="Collections" seeAllTo="/collections" variant="landscape" className="row--compact">
        {collections.data?.map((item) => (
          <MediaCard key={item.Id} item={item} variant="landscape" />
        ))}
      </Row>
    ),

    discover: (recs.data?.discover.length ?? 0) > 0 && (
      <Row key="discover" title="Discover" eyebrow="From your library" variant="landscape" className="row--wide">
        {recs.data?.discover.map((p) => (
          <PickCard key={p.item.Id} pick={p} onOpen={onOpen} wide />
        ))}
      </Row>
    ),

    "personal-3": renderPersonal(2),

    genres: <GenreRow key="genres" preferred={recs.data?.topGenres ?? []} counts={recs.data?.genreCounts} />,
  };
  const rows = order
    .filter(isShown)
    .map((id) => rowFor[id])
    .filter(Boolean);

  return (
    <div className="home">
      <h1 className="sr-only">Home</h1>
      {ambient && <div className="home__ambient" style={{ backgroundImage: `url("${ambient}")` }} aria-hidden="true" />}
      <MediaBar onBackdropChange={onBackdropChange} />
      <TvSpotlight />

      <div className="home__rows">
        <div className="studio-actions">
          <Link className="chip" to="/hub">
            Franchises
          </Link>
          <Link className="chip" to="/hub/discover">
            Find something new
          </Link>
          <Link className="chip" to="/hub/calendar">
            Calendar
          </Link>
          <Link className="chip" to="/hub/queue">
            Play Next
          </Link>
        </div>
        {[resume, nextUp, recent, anime, series, movies, watchlist, collections].map(
          (q, i) =>
            q.isError && (
              <button key={i} className="chip" onClick={() => void q.refetch()}>
                Retry {["Continue Watching", "Next Up", "Recent", "Anime", "Series", "Movies", "Watchlist", "Collections"][i]}
              </button>
            ),
        )}
        {recs.error && (
          <button className="chip" onClick={recs.retry}>
            Retry recommendations
          </button>
        )}
        <Rows>{rows}</Rows>
        <PinnedShelves />
        <div className="home__edit">
          <Link to="/profile?tab=settings#settings-home">
            <Icon name="sliders" size={16} /> Choose and arrange these rows
          </Link>
        </div>
      </div>
    </div>
  );
}

/** Reasons show on the main row only; section rows already say why in their heading. */
function PickCard({
  pick,
  onOpen,
  onDismiss,
  seenRef,
  showReason,
  wide,
}: {
  pick: UiPick;
  seenRef?: ReturnType<typeof useSeen>;
  /** A wide picture with the name over it. */
  wide?: boolean;
  onOpen: (i: BaseItem) => void;
  onDismiss?: (i: BaseItem) => void;
  showReason?: boolean;
}) {
  return (
    <div className={`pick pick--${pick.strength}`} ref={seenRef} data-seen={pick.item.Id} onClickCapture={() => onOpen(pick.item)}>
      <MediaCard
        item={pick.item}
        variant={wide ? "landscape" : "poster"}
        plain={wide}
        caption={showReason ? pick.reason.text : undefined}
        onDismiss={onDismiss}
      />
    </div>
  );
}
