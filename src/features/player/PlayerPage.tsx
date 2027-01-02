import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type Hls from "hls.js";
import { chooseEdition, folderOf } from "@/api/duplicates";
import { plainError } from "@/api/errors";
import { getEpisodes, getItem, getMediaSegments } from "@/api/jellyfin";
import { landscapeImage } from "@/api/images";
import { episodeCode, joinDots, TICKS_PER_SECOND, yearOf } from "@/api/format";
import { getPlaylistItems } from "@/api/playlists";
import { remotePlay, syncPlay } from "@/api/sessions";
import type { BaseItem, MediaSegment } from "@/api/types";
import { useAuth } from "@/auth/AuthProvider";
import { Artwork } from "@/components/Artwork";
import { Icon } from "@/components/Icon";
import { JellyfinMark } from "@/components/JellyfinLogo";
import { showToast, ToastHost } from "@/components/Toast";
import { logEvent } from "@/features/diagnostics/log";
import { useCastBridge, type CastDevice } from "@/features/cast/bridge";
import { castPlay, castTarget, type CastFrom } from "@/features/cast/cast";
import { CastMenu } from "@/features/cast/CastMenu";
import { buildDiagnostics, copyText } from "@/features/diagnostics/report";
import { around, following } from "@/features/playlists/logic";
import { isFinished, ratingTarget, shouldPrompt } from "@/features/ratings/logic";
import { readRatingPrefs } from "@/features/ratings/prefs";
import { queueRatePrompt } from "@/features/ratings/prompt";
import { readRatings } from "@/features/ratings/store";
import { getTogether, setPlayTarget, useTogether } from "@/features/together/store";
import { useSyncPlayer, type SyncPlayer } from "@/features/together/useSyncPlayer";
import { usePageTitle } from "@/platform/pageTitle";
import { usePlatform } from "@/platform/platform";
import { isBackKey, moveFocus } from "@/platform/spatialNavigation";
import { usePlayerCommands } from "./commands";
import { QUALITY_OPTIONS } from "./deviceProfile";
import { externalEngine, type ExternalEngine } from "./external";
import { ExternalPlayback } from "./ExternalPlayback";
import { episodeNeighbours, needsHlsJs, requestStream, resolvePlayable, type StreamInfo, type StreamOptions } from "./playback";
import { activeCredits, activeSkip, autoSkipNow, nextChapter, outroStart, skipLabel, startTicks, subtitleChange, toggledSubtitle } from "./playerLogic";
import { BottomBar, PlaybackInfo, TopBar, type Menu } from "./PlayerChrome";
import {
  readAutoSkip,
  readMatchFrameRate,
  readPauseInfo,
  readSkipEditorKey,
  readSound,
  readSubtitleStyle,
  saveSound,
  readQuality,
  readRate,
  readVolume,
  rememberedVersion,
  rememberVersion,
  saveQuality,
  saveRate,
  saveSubtitleStyle,
  saveVolume,
  type SubtitleStyle,
} from "./prefs";
import { useAudioEffects, type SoundPrefs } from "./audioEffects";
import { setSleepTimer, useSleep } from "./sleepTimer";
import { pickSource } from "./streamPlan";
import { carriedTracks, rememberTrack } from "./trackChoices";
import { PauseInfo } from "./PauseInfo";
import { afterPlayback, PlaybackReporter } from "./reporter";
import { useMediaHealth } from "./useMediaHealth";
import { useOsControls } from "./useOsControls";
import { shuffleEpisode } from "./shuffle";
import type { DownloadRecord } from "@/features/downloads/logic";
import { offlineNeighbours, offlineStart } from "@/features/downloads/logic";
import { OfflineReporter, offlineStream } from "@/features/downloads/offlinePlayback";
import { findDownload, readDownloads } from "@/features/downloads/store";
import { FillerBadge } from "@/features/filler/FillerBadge";
import { useQueue, useProtected } from "@/features/hub/state";
import { useSession } from "@/features/hub/history";
import { episodeGap } from "./gap";
import { useEpisodeTitle } from "@/features/filler/names";
import { useFillerIds } from "@/features/filler/store";
import { useSkipLearning, useSkipSegments } from "./learnedSkips";
import { SkipEditor } from "./SkipEditor";
import { useSubtitles } from "./useSubtitles";
import { useUpNext } from "./useUpNext";
import "./player.css";

type IosVideo = HTMLVideoElement & { webkitEnterFullscreen?: () => void };

const HIDE_AFTER_MS = 3200;
/** Paused and untouched this long: "You're watching" comes up. */
const PAUSE_INFO_AFTER_MS = 6000;

export default function PlayerPage() {
  const { id = "" } = useParams();
  const [params] = useSearchParams();
  const { status } = useAuth();
  // Full screen carries on from one episode to the next, and ends with the player.
  useEffect(
    () => () => {
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      setSleepTimer(null);
    },
    [],
  );
  // A download plays from the device: asked for, or the only way while offline.
  if (params.has("offline") || status === "offline") return <OfflineRoute key={id} id={id} />;
  // Remount per title, per hand-off back from a native player and per group queue or playlist
  // entry, so each gets a clean session.
  return <PlayerRoute key={[id, params.get("engine"), params.get("together"), params.get("at")].join("-")} id={id} />;
}

/** A downloaded title in the page's own player, with Up Next through the other downloaded episodes. */
function OfflineRoute({ id }: { id: string }) {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  // Read once: saving progress updates the record, which must not restart playback.
  const [record] = useState(() => findDownload(id));
  const [{ prev, next }] = useState(() => offlineNeighbours(readDownloads(), id));
  const position = useRef(0);
  const segments = useSkipSegments(record?.item, record?.segments);
  const exit = useCallback(() => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    if (window.history.length > 1) navigate(-1);
    else navigate("/downloads", { replace: true });
  }, [navigate]);
  const playItem = useCallback(
    (target: BaseItem | null | undefined) => target && navigate(`/play/${target.Id}?offline=1&start=0`, { replace: true }),
    [navigate],
  );
  if (!record || record.state !== "done") return <PlaybackError message="This title isn't downloaded on this device." onBack={exit} />;
  const start = params.get("start") !== null ? startTicks(record.item, params.get("start")) : offlineStart(record);
  return (
    <WebPlayer
      item={record.item}
      next={next}
      prev={prev}
      segments={segments}
      startTicks={start}
      subtitleIndex={record.subtitleIndex}
      position={position}
      exit={exit}
      playItem={playItem}
      offline={record}
    />
  );
}

/**
 * Where a title plays: on the device chosen in "Play on", for the whole Watch Together
 * group, in the native player (Android app, mpv), or in this page's own player.
 */
function PlayerRoute({ id }: { id: string }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [params] = useSearchParams();
  const { user } = useAuth();
  const together = useTogether();
  const here = params.has("here") || params.has("together");

  const clip = params.has("clip");

  // Resolved once per mount: a background refetch would restart the stream.
  const resolved = useQuery({
    queryKey: ["play", id],
    // A clip from a show's Extras row is played itself, not the episode whose number it has.
    queryFn: () => resolvePlayable(id, clip),
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
    refetchOnMount: "always",
    refetchOnReconnect: false,
  });
  const item = resolved.data;
  // Shuffling a series: "next" is a random episode, and there's no "previous".
  const shuffle = params.get("shuffle");
  const neighbours = useQuery({
    queryKey: ["play", "neighbours", item?.Id, shuffle],
    queryFn: async () => (shuffle ? { prev: null, next: await shuffleEpisode(shuffle, item!.Id) } : episodeNeighbours(item!)),
    enabled: item?.Type === "Episode" && !clip,
    staleTime: shuffle ? Infinity : 60_000,
  });
  // Playing through a playlist, in its order or a shuffled one (`mix`): before and after are the
  // playlist's, from the place this title has in it (`at`).
  const list = params.get("list");
  const mix = numberParam(params.get("mix"));
  const place = numberParam(params.get("at"));
  const inList = useQuery({
    queryKey: ["play", "list", list, mix, place, id, item?.Id],
    queryFn: async () => around(await getPlaylistItems(list!), [id, item!.Id], mix, place),
    enabled: Boolean(list && item),
    staleTime: Infinity,
  });
  const { ids: order, remove: removeQueued } = useQueue();
  const queuing = params.has("queue");

  const pos = order.indexOf(id);
  const after = pos < 0 ? undefined : order[pos + 1];
  const nextInQueue = useQuery({ queryKey: ["queue-next", after], queryFn: () => getItem(after!), enabled: queuing && !!after });
  const beside = queuing ? { next: nextInQueue.data ?? null, prev: null } : list ? inList.data : neighbours.data;
  const kept = [queuing && "&queue=1", shuffle && `&shuffle=${shuffle}`, list && `&list=${list}`, mix !== undefined && `&mix=${mix}`].filter(Boolean).join("");
  const along = `${kept}${place === undefined ? "" : `&at=${place}`}`;
  // Whether the show is still airing: catching up on one isn't finishing it.
  const series = useQuery({
    queryKey: ["play", "series", item?.SeriesId],
    queryFn: () => getItem(item!.SeriesId!, []),
    enabled: item?.Type === "Episode" && Boolean(item.SeriesId),
    staleTime: 30 * 60_000,
  });
  const segments = useQuery({
    queryKey: ["segments", item?.Id],
    queryFn: () =>
      getMediaSegments(item!.Id)
        .then((r) => r.Items)
        .catch(() => [] as MediaSegment[]),
    enabled: Boolean(item),
    staleTime: Infinity,
  });
  // Plus, with Learn skips on, those found in chapter names and learned this season.
  const skipSegments = useSkipSegments(item, segments.data);

  const exit = useCallback(() => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    if (window.history.length > 1) navigate(-1);
    else navigate(item ? `/details/${item.Type === "Episode" ? item.SeriesId : item.Id}` : "/", { replace: true });
  }, [navigate, item]);
  const listed = inList.data;
  const playItem = useCallback(
    (target: BaseItem | null | undefined) => {
      if (!target) return;
      if (queuing && after === target.Id) removeQueued(id);
      const at = !listed || listed.at < 0 ? undefined : target === listed.next ? listed.at + 1 : target === listed.prev ? listed.at - 1 : undefined;
      navigate(`/play/${target.Id}?start=0${kept}${at === undefined ? "" : `&at=${at}`}`, { replace: true });
    },
    [navigate, kept, listed, queuing, after, id, removeQueued],
  );
  // One picked from the episode list carries on from where it was left.
  const playEpisode = useCallback((target: BaseItem) => navigate(`/play/${target.Id}`, { replace: true }), [navigate]);
  usePageTitle(item && (item.Type === "Episode" ? `${item.SeriesName}: ${item.Name}` : item.Name));

  // ---- where it plays ------------------------------------------------------------------
  type Route = { kind: "pending" } | { kind: "remote" } | { kind: "group"; failed?: boolean } | { kind: "external"; engine: ExternalEngine } | { kind: "web" };
  const [route, setRoute] = useState<Route>({ kind: "pending" });
  const start = item ? startTicks(item, params.get("start")) : 0;
  const version = params.get("version") ?? (item ? rememberedVersion(item.Id) : undefined);
  // The subtitle and audio last chosen in this show, unless the link names tracks itself.
  const carried = useMemo(
    () => (item ? carriedTracks(user?.Id, item, pickSource(item.MediaSources, version)?.MediaStreams ?? item.MediaStreams, user?.Configuration) : {}),
    // Worked out once per title, as it starts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [item?.Id],
  );
  const audioParam = numberParam(params.get("audio")) ?? carried.audioIndex;
  const subtitleParam = numberParam(params.get("subtitle")) ?? carried.subtitleIndex;
  const inGroup = Boolean(together.group);
  useEffect(() => {
    if (!item || route.kind !== "pending") return;
    let cancelled = false;
    (async () => {
      const target = getTogether().target;
      if (target && !here) {
        if (target.CastId) {
          // Chosen tracks belong to one version; without any, the TV picks the version that suits it.
          const chosen = audioParam !== undefined || subtitleParam !== undefined;
          await castPlay({ id: target.CastId, name: target.DeviceName ?? "" }, item, {
            startTicks: start,
            mediaSourceId: version ?? (chosen ? pickSource(item.MediaSources, version)?.Id : undefined),
            audioIndex: audioParam,
            subtitleIndex: subtitleParam,
          });
        } else await remotePlay(target.Id, list ? await followingInList(list, [id, item.Id], mix, place) : [item.Id], start, version ?? undefined);
        logEvent("remote", `Sent ${item.Id} to ${target.DeviceName}`);
        if (!cancelled) navigate("/together", { replace: true });
        return;
      }
      if (inGroup && !here) {
        // Everyone in the group starts it; the queue update brings this device back here.
        const ids = list
          ? await followingInList(list, [id, item.Id], mix, place)
          : item.Type === "Episode" && item.SeriesId
            ? await followingEpisodes(item)
            : [item.Id];
        await syncPlay.setQueue(ids, start);
        if (!cancelled) setRoute({ kind: "group" });
        window.setTimeout(() => !cancelled && setRoute((r) => (r.kind === "group" ? { kind: "group", failed: true } : r)), 10_000);
        return;
      }
      const engine = params.get("engine") === "web" || inGroup ? null : await externalEngine();
      if (!cancelled) setRoute(engine ? { kind: "external", engine } : { kind: "web" });
    })().catch((e) => {
      logEvent("playback", `Couldn't start: ${e instanceof Error ? e.message : e}`, "error");
      if (!cancelled) {
        if (getTogether().target && !here) {
          showToast("Couldn't reach that device. Playing here.");
          setPlayTarget(null);
        }
        setRoute({ kind: "web" });
      }
    });
    return () => {
      cancelled = true;
    };
    // Decided once, when the title has loaded.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item]);

  // ---- leaving: refresh what depends on watch state, and ask for a rating ---------------
  const position = useRef(start / TICKS_PER_SECOND);
  const duration = item?.RunTimeTicks ? item.RunTimeTicks / TICKS_PER_SECOND : 0;
  const lastItem = useRef(item);
  lastItem.current = item;
  const rateCheck = useRef(() => {});
  rateCheck.current = () => {
    if (!item || !user || route.kind === "remote" || route.kind === "pending") return;
    // The last episode out only counts once we know whether more are coming.
    let next = neighbours.data ? neighbours.data.next : undefined;
    if (next === null && item.SeriesId && !series.isSuccess && !series.isError) next = undefined;
    const target = ratingTarget(item, next, { seasons: readRatingPrefs().rateSeasons, seriesStatus: series.data?.Status });
    if (isFinished(position.current, duration, outroStart(skipSegments))) {
      if (queuing && !after && pos >= 0) removeQueued(id);
      if (shouldPrompt(target, readRatings(user.Id))) queueRatePrompt(target);
    }
  };
  useEffect(
    () => () => {
      rateCheck.current();
      // Resume points, Continue Watching and recommendations reflect this session, once
      // the player's stop report has reached the server.
      const played = lastItem.current;
      if (!played) return;
      const ids = new Set([id, played.Id, played.SeriesId, played.SeasonId].filter(Boolean));
      void afterPlayback(played.Id).then(() => {
        void queryClient.invalidateQueries({
          predicate: ({ queryKey: [key, detail, row] }) => {
            if (key === "rec") return detail === "history";
            if (key === "home") {
              if (detail === "library") return row === "anime" || row === (played.Type === "Movie" ? "movies" : "series");
              return ["resume", "nextup", "recent", "new-arrivals", "watchlist", "collections"].includes(String(detail));
            }
            return ["item", "episodes", "nextup", "seasons"].includes(String(key)) && ids.has(String(detail));
          },
        });
      });
    },
    [queryClient, id],
  );

  const backdrop = item ? landscapeImage(item, 1280) : null;
  const waiting = (message: string, actions?: React.ReactNode) => (
    <div className="player player--external" data-nav-trap>
      {backdrop && (
        <div className="player__poster">
          <Artwork image={backdrop} alt="" eager />
        </div>
      )}
      <div className="player__message">
        <JellyfinMark size={44} />
        <p>{message}</p>
        <div className="player__message-actions">
          {actions}
          <button className="btn btn--secondary btn--md" onClick={exit} autoFocus>
            Go back
          </button>
        </div>
      </div>
    </div>
  );

  if (resolved.isError) return <PlaybackError message={plainError(resolved.error, "This item couldn't be loaded.")} onBack={exit} />;
  if (!item || route.kind === "pending") return waiting("Loading…");
  if (route.kind === "remote") return waiting(`Sending to ${together.target?.DeviceName ?? "the other device"}…`);
  if (route.kind === "group")
    return waiting(
      route.failed ? "The group didn't start it. Check that everyone can play this title." : `Starting for ${together.group?.GroupName ?? "the group"}…`,
      route.failed && (
        <button
          className="btn btn--primary btn--md"
          onClick={() => navigate(`/play/${item.Id}?start=${start / TICKS_PER_SECOND}&here=1${along}`, { replace: true })}
        >
          Play just here
        </button>
      ),
    );
  if (route.kind === "external")
    return (
      <ExternalPlayback
        engine={route.engine}
        item={item}
        next={beside?.next ?? null}
        prev={beside?.prev ?? null}
        segments={skipSegments ?? []}
        startTicks={start}
        mediaSourceId={version ?? undefined}
        audioIndex={audioParam}
        subtitleIndex={subtitleParam}
        autoplay={user?.Configuration?.EnableNextEpisodeAutoPlay !== false}
        matchFrameRate={readMatchFrameRate()}
        onPosition={(s) => (position.current = s)}
        onFallback={(s) => {
          showToast("Playing in Argent's own player instead");
          navigate(`/play/${item.Id}?start=${Math.floor(s)}&engine=web${version ? `&version=${version}` : ""}${along}`, { replace: true });
        }}
        playItem={playItem}
        exit={exit}
      />
    );
  return (
    <WebPlayer
      item={item}
      next={beside?.next ?? null}
      prev={beside?.prev ?? null}
      segments={skipSegments}
      startTicks={start}
      mediaSourceId={version ?? undefined}
      audioIndex={audioParam}
      subtitleIndex={subtitleParam}
      position={position}
      exit={exit}
      playItem={playItem}
      playEpisode={playEpisode}
      playCopy={(copyId, s) => navigate(`/play/${copyId}?start=${s}&engine=web${along}`, { replace: true })}
      onCast={
        inGroup
          ? undefined
          : async (device, from) => {
              await castPlay(device, item, from);
              setPlayTarget(castTarget(device));
              navigate("/together", { replace: true });
            }
      }
    />
  );
}

const numberParam = (v: string | null) => (v !== null && v !== "" && Number.isFinite(Number(v)) ? Number(v) : undefined);

/** A playlist from this title on, for another device or a group. */
async function followingInList(list: string, ids: string[], mix?: number, place?: number): Promise<string[]> {
  // The copy that was going to play here, then the rest.
  return [ids[ids.length - 1], ...following(await getPlaylistItems(list), ids, mix, place).slice(0, 49)];
}

/** What the next title is, under its name: "S2 · E5", with the show when it's another one, or a film's year. */
const nextCode = (next: BaseItem, item: BaseItem) => joinDots([next.SeriesId !== item.SeriesId && next.SeriesName, episodeCode(next) || yearOf(next)]);

/** A group watching an episode carries on through the rest of the series. */
async function followingEpisodes(item: BaseItem): Promise<string[]> {
  const all = (await getEpisodes(item.SeriesId!)).Items.filter((e) => e.LocationType !== "Virtual");
  const i = all.findIndex((e) => e.Id === item.Id);
  if (i < 0) return [item.Id];
  const queue = all.slice(i, i + 50);
  const gap = queue.findIndex((e, n) => n > 0 && episodeGap(queue[n - 1], e));
  if (gap > 0) showToast("Group queue stops before a possible episode gap.");
  return (gap > 0 ? queue.slice(0, gap) : queue).map((e) => e.Id);
}

function PlaybackError({ message, onBack, onRetry }: { message: string; onBack: () => void; onRetry?: () => void }) {
  const [copied, setCopied] = useState(false);
  const technical = /cannot read|is not a function|undefined|syntaxerror|typeerror|unexpected token|failed to execute/i.test(message);
  return (
    <div className="player player--error">
      <div className="player__message">
        <JellyfinMark size={44} />
        <h2>Playback unavailable</h2>
        <p>{technical ? "Argent couldn't load this stream. Try again or choose another title." : message}</p>
        {technical && <details className="error-details"><summary>Technical details</summary>{message}</details>}
        <div className="player__message-actions">
          <button className="btn btn--secondary btn--md" onClick={onBack} data-autofocus autoFocus>
            Go back
          </button>
          {onRetry && (
            <button className="btn btn--primary btn--md" onClick={onRetry}>
              Try a compatible stream
            </button>
          )}
          <button
            className="btn btn--ghost btn--md"
            onClick={async () => setCopied(await copyText(await buildDiagnostics()))}
            title="For a bug report: what this device is and what the player did"
          >
            <Icon name={copied ? "check" : "copy"} size={16} /> {copied ? "Copied" : "Copy diagnostics"}
          </button>
        </div>
      </div>
    </div>
  );
}

// ---- the page's own player ------------------------------------------------------------

function WebPlayer(props: {
  item: BaseItem;
  next: BaseItem | null;
  prev: BaseItem | null;
  segments: MediaSegment[] | undefined;
  startTicks: number;
  mediaSourceId?: string;
  audioIndex?: number;
  subtitleIndex?: number;
  /** Kept current for the rating prompt when the player closes. */
  position: React.MutableRefObject<number>;
  exit: () => void;
  playItem: (item: BaseItem | null | undefined) => void;
  /** Go to an episode picked from the list. */
  playEpisode?: (item: BaseItem) => void;
  /** Switch to another edition's copy of this episode, at this many seconds in. */
  playCopy?: (id: string, seconds: number) => void;
  /** Carry on watching on a Chromecast. Not given in a group. */
  onCast?: (device: CastDevice, from: CastFrom) => Promise<void>;
  /** Play this download from the device rather than streaming from the server. */
  offline?: DownloadRecord;
}) {
  const { item, next, prev, segments, exit } = props;
  const platform = usePlatform();
  const { user } = useAuth();

  const video = useRef<HTMLVideoElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const hls = useRef<Hls | null>(null);
  const [stream, setStream] = useState<StreamInfo | null>(null);
  const [opts, setOpts] = useState<StreamOptions>(() => ({
    startTicks: props.startTicks,
    maxBitrate: readQuality(QUALITY_OPTIONS[0].bitrate),
    mediaSourceId: props.mediaSourceId,
    audioIndex: props.audioIndex,
    subtitleIndex: props.subtitleIndex,
  }));
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [playing, setPlaying] = useState(false);
  const [current, setCurrent] = useState(0);
  const session = useSession(item, props.offline ? "Offline" : "Browser");
  useEffect(() => {
    session.current(current, !playing);
  }, [session, current, playing]);
  const [buffered, setBuffered] = useState(0);
  const [volume, setVolume] = useState(readVolume);
  const [muted, setMuted] = useState(false);
  // The last speed chosen. A group plays at one speed.
  const [rate, setRate] = useState(() => (getTogether().group ? 1 : readRate()));
  const [fullscreen, setFullscreen] = useState(false);
  /** In the iPhone's own full-screen player (see toggleFullscreen). */
  const [nativeFullscreen, setNativeFullscreen] = useState(false);
  const [visible, setVisible] = useState(true);
  const [menu, setMenu] = useState<Menu>(null);
  const castBridge = useCastBridge();
  const canCast = Boolean(castBridge && props.onCast);
  const [scrubbing, setScrubbing] = useState(false);
  const fellBack = useRef(false);
  const pendingSeek = useRef<number | null>(null);
  const notice = useCallback((m: string) => showToast(m), []);

  const duration = item.RunTimeTicks ? item.RunTimeTicks / TICKS_PER_SECOND : video.current?.duration || 0;
  const sync: SyncPlayer | null = useSyncPlayer({ video, itemId: item.Id, onStop: exit });

  // ---- reporting ------------------------------------------------------------------
  const live = useRef({ current: 0, playing: false, muted: false, volume: 1, rate: 1 });
  // Until playback has actually reached the start point, the element reports 0:00.
  // Sending that would make Jellyfin wipe the resume point, so report the start point.
  const startSeconds = useRef(0);
  const reachedStart = useRef(false);
  live.current = { current, playing, muted, volume, rate };
  const positionNow = () => (reachedStart.current ? (video.current?.currentTime ?? live.current.current) : startSeconds.current);
  props.position.current = reachedStart.current ? current : Math.max(current, startSeconds.current);
  const reporter = useMemo(() => {
    const read = () => ({
      positionSeconds: positionNow(),
      paused: !live.current.playing,
      muted: live.current.muted,
      volume: live.current.volume,
      playbackRate: live.current.rate,
    });
    // A download keeps its own watch state, sent to the server once it's reachable.
    return props.offline ? new OfflineReporter(props.offline.id, read) : new PlaybackReporter(read);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onHide = () => reporter.stop();
    window.addEventListener("pagehide", onHide);
    return () => {
      window.removeEventListener("pagehide", onHide);
      reporter.stop();
    };
  }, [reporter]);

  // ---- stream ---------------------------------------------------------------------
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    (props.offline ? offlineStream(props.offline) : requestStream(item, opts))
      .then((s) => {
        if (cancelled) return;
        pendingSeek.current = opts.startTicks / TICKS_PER_SECOND;
        startSeconds.current = opts.startTicks / TICKS_PER_SECOND;
        reachedStart.current = false;
        setStream(s);
      })
      .catch((e) => !cancelled && setError(plainError(e, "Playback failed.")));
    return () => {
      cancelled = true;
    };
  }, [item, opts]);

  /** Rebuild the stream (audio change, burned-in subtitle, quality, version) at the current position. */
  const reload = useCallback(
    (patch: Partial<StreamOptions>) => {
      // Before the stream reaches its start point the element reads 0:00; keep the start.
      const position = reachedStart.current ? (video.current?.currentTime ?? live.current.current) : startSeconds.current;
      // Always restate both tracks: if either is left out, the server substitutes the
      // user's remembered track instead of the one playing now.
      const tracks = { audioIndex: stream?.audioIndex, subtitleIndex: stream?.subtitleIndex ?? -1, mediaSourceId: stream?.source.Id };
      setOpts((o) => ({ ...o, ...tracks, ...patch, startTicks: Math.round(position * TICKS_PER_SECOND) }));
    },
    [stream],
  );

  // ---- attach the source ----------------------------------------------------------
  const syncRef = useRef(sync);
  syncRef.current = sync;
  useEffect(() => {
    const el = video.current;
    if (!el || !stream) return;
    let destroyed = false;
    const start = pendingSeek.current ?? 0;

    const attach = async () => {
      hls.current?.destroy();
      hls.current = null;
      if (stream.hls && needsHlsJs()) {
        const { default: HlsCtor } = await import("hls.js");
        if (destroyed) return;
        const h = new HlsCtor({
          startPosition: start,
          maxBufferLength: 30,
          maxMaxBufferLength: 120,
          backBufferLength: 60,
          manifestLoadingTimeOut: 20_000,
          fragLoadingTimeOut: 60_000,
        });
        hls.current = h;
        let recoveries = 0;
        h.on(HlsCtor.Events.ERROR, (_e, data) => {
          if (data.fatal || import.meta.env.DEV)
            logEvent(
              "hls",
              `${data.type} ${data.details}${data.fatal ? " (fatal)" : ""} ${data.reason ?? data.error?.message ?? ""}`,
              data.fatal ? "error" : "warn",
            );
          if (!data.fatal) return;
          // Recover a media error at most twice; looping recovery hammers the server.
          if (data.type === HlsCtor.ErrorTypes.MEDIA_ERROR && recoveries++ < 2) h.recoverMediaError();
          else setError("The stream was interrupted. Check your connection to the server.");
        });
        h.loadSource(stream.url);
        h.attachMedia(el);
        pendingSeek.current = null;
      } else {
        el.src = stream.url;
      }
      el.volume = volume;
      // Both: a new source goes back to the default one.
      el.defaultPlaybackRate = rate;
      el.playbackRate = rate;
      // In a group, the group says when to start.
      if (!syncRef.current) el.play().catch(() => setPlaying(false));
    };
    attach();

    reporter.start({
      itemId: item.Id,
      mediaSourceId: stream.source.Id,
      playSessionId: stream.playSessionId,
      method: stream.method,
      audioIndex: stream.audioIndex,
      subtitleIndex: stream.subtitleIndex,
      runtimeTicks: item.RunTimeTicks,
    });

    return () => {
      destroyed = true;
      hls.current?.destroy();
      hls.current = null;
    };
    // Only a new play session needs a new source; switching a text subtitle must not
    // restart playback.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stream?.playSessionId, stream?.url]);

  // ---- video events ---------------------------------------------------------------
  useEffect(() => {
    const el = video.current;
    if (!el) return;
    const onMeta = () => {
      if (pendingSeek.current !== null) {
        if (pendingSeek.current > 0) el.currentTime = pendingSeek.current;
        pendingSeek.current = null;
      }
    };
    const onPlaying = () => {
      if (el.currentTime >= startSeconds.current - 5) reachedStart.current = true;
      setLoading(false);
      setPlaying(true);
    };
    const onPause = () => {
      setPlaying(false);
      reporter.progress("Pause");
    };
    const onPlay = () => reporter.progress("Unpause");
    const onWaiting = () => setLoading(true);
    const onCanPlay = () => setLoading(false);
    // Browsers send "waiting" for seeks and short stalls (the jump to the resume point,
    // a skip, hls.js nudging past a gap) but don't always follow it with "playing" or
    // "canplay", which left the spinner over a video that was playing. So the spinner
    // also goes once the picture is seen moving, or a seek lands on buffered video.
    const ready = () => el.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA && !el.seeking;
    let lastTime = el.currentTime;
    const onTime = () => {
      setCurrent(el.currentTime);
      if (el.buffered.length) setBuffered(el.buffered.end(el.buffered.length - 1));
      const moved = el.currentTime !== lastTime;
      lastTime = el.currentTime;
      if (moved && !el.paused && ready()) setLoading(false);
    };
    const onSeeked = () => {
      // A completed seek (ours to the resume point, or the viewer's) means currentTime is real.
      if (el.currentTime > 1 || startSeconds.current < 1) reachedStart.current = true;
      lastTime = el.currentTime;
      if (ready()) setLoading(false);
      reporter.nudge("TimeUpdate");
    };
    const onVolume = () => {
      setVolume(el.volume);
      setMuted(el.muted);
      saveVolume(el.volume);
      reporter.nudge("VolumeChange");
    };
    const onError = () => {
      const code = el.error?.code;
      // A file the browser claimed it could play but couldn't: ask the server to remux/transcode.
      if (stream?.method === "DirectPlay" && !fellBack.current) {
        fellBack.current = true;
        logEvent("playback", `Media error ${code ?? "?"} on Direct Play of ${stream.source.Container}; retrying without it`, "warn");
        notice("Switching to a compatible stream…");
        reload({ disableDirectPlay: true });
        return;
      }
      logEvent("playback", `Media error ${code ?? "?"} on ${stream?.method ?? "stream"}`, "error");
      setError("This video couldn't be played on this device.");
    };
    const events: [string, () => void][] = [
      ["loadedmetadata", onMeta],
      ["playing", onPlaying],
      ["pause", onPause],
      ["play", onPlay],
      ["waiting", onWaiting],
      ["canplay", onCanPlay],
      ["timeupdate", onTime],
      ["seeked", onSeeked],
      ["volumechange", onVolume],
      ["error", onError],
    ];
    events.forEach(([e, fn]) => el.addEventListener(e, fn));
    return () => events.forEach(([e, fn]) => el.removeEventListener(e, fn));
  }, [stream, reporter, reload, notice]);

  useMediaHealth({ video, stream, streamOpts: opts, reload, onNotice: notice });
  const [sound, setSound] = useState<SoundPrefs>(readSound);
  // Web Audio can't take the sound of a stream the browser plays natively (Safari, TVs).
  const soundSupported = !(stream?.hls && !needsHlsJs()) && typeof AudioContext !== "undefined";
  useAudioEffects(video, sound, soundSupported);
  const subs = useSubtitles({ video, stream, nativeFullscreen, reload, onNotice: notice });
  const [subtitleStyle, setSubtitleStyle] = useState(readSubtitleStyle);
  const sleep = useSleep(video);
  const sleepAtEnd = sleep === "end" && !sync;

  // ---- controls visibility --------------------------------------------------------
  const hideTimer = useRef(0);
  // Movement while paused restarts the wait for "You're watching" (and clears it).
  const [activity, setActivity] = useState(0);
  const poke = useCallback(() => {
    if (video.current?.paused) setActivity((a) => a + 1);
    setVisible(true);
    window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => {
      if (!video.current?.paused) setVisible(false);
    }, HIDE_AFTER_MS);
  }, []);
  useEffect(() => {
    if (!playing || menu || scrubbing) {
      setVisible(true);
      window.clearTimeout(hideTimer.current);
    } else poke();
  }, [playing, menu, scrubbing, poke]);

  const [pauseInfo, setPauseInfo] = useState(false);
  const pauseInfoOn = useMemo(readPauseInfo, []);
  useEffect(() => {
    setPauseInfo(false);
    if (playing || menu || scrubbing || loading || !pauseInfoOn) return;
    const t = window.setTimeout(() => {
      if (!video.current?.paused || !reachedStart.current) return;
      setPauseInfo(true);
      setVisible(false);
    }, PAUSE_INFO_AFTER_MS);
    return () => window.clearTimeout(t);
  }, [playing, menu, scrubbing, loading, pauseInfoOn, activity]);

  // ---- actions (a Watch Together group decides play, pause and seek) ----------------
  const togglePlay = useCallback(() => {
    const el = video.current;
    if (!el) return;
    if (syncRef.current) syncRef.current.toggle();
    else if (el.paused) el.play().catch(() => {});
    else el.pause();
  }, []);
  const seekTo = useCallback((t: number) => {
    const el = video.current;
    if (!el) return;
    const to = Math.max(0, Math.min(t, (el.duration || Infinity) - 0.5));
    if (syncRef.current) {
      syncRef.current.seek(to);
      return;
    }
    el.currentTime = to;
    setCurrent(el.currentTime);
  }, []);
  // The viewer's own seeks (not skips or resuming) teach Learn skips what they jump over.
  const learning = useSkipLearning({ item, segments, duration, active: !sync });
  const userSeek = useCallback(
    (t: number) => {
      const from = video.current?.currentTime ?? 0;
      seekTo(t);
      learning.observe(from, Math.max(0, Math.min(t, video.current?.duration || Infinity)));
    },
    [seekTo, learning],
  );
  const seekBy = useCallback((d: number) => userSeek((video.current?.currentTime ?? 0) + d), [userSeek]);
  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    // The whole page, not the player: the player remounts for the next episode, which
    // would drop out of full screen with it. PlayerPage leaves full screen on the way out.
    else if (document.fullscreenEnabled) document.documentElement.requestFullscreen?.().catch(() => {});
    // iPhone Safari can't put a page element full screen, only the video, in its own player.
    else (video.current as IosVideo | null)?.webkitEnterFullscreen?.();
  }, []);
  /** Carries on from here on a Chromecast; if it can't be reached, carries on here. */
  const castTo = async (device: CastDevice) => {
    setMenu(null);
    const v = video.current;
    const wasPlaying = Boolean(v && !v.paused);
    v?.pause();
    showToast(`Connecting to ${device.name}…`);
    try {
      await props.onCast?.(device, {
        startTicks: Math.round(props.position.current * TICKS_PER_SECOND),
        mediaSourceId: stream?.source.Id,
        audioIndex: stream?.audioIndex,
        subtitleIndex: stream?.subtitleIndex,
      });
      showToast(`Sent to ${device.name}`);
    } catch (e) {
      logEvent("cast", `Couldn't play on ${device.name}: ${e instanceof Error ? e.message : e}`, "error");
      showToast(`Couldn't connect to ${device.name}`);
      if (wasPlaying) v?.play().catch(() => {});
    }
  };
  const goNext = useCallback(() => (syncRef.current?.hasNext ? syncRef.current.next() : props.playItem(next)), [next, props]);
  const goPrev = useCallback(() => (syncRef.current?.hasPrevious ? syncRef.current.previous() : props.playItem(prev)), [prev, props]);

  useEffect(() => {
    const on = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", on);
    return () => document.removeEventListener("fullscreenchange", on);
  }, []);

  // The iPhone's own player draws subtitles itself, so the chosen track is shown while it's open.
  useEffect(() => {
    const el = video.current;
    if (!el) return;
    const begin = () => setNativeFullscreen(true);
    const end = () => setNativeFullscreen(false);
    el.addEventListener("webkitbeginfullscreen", begin);
    el.addEventListener("webkitendfullscreen", end);
    return () => {
      el.removeEventListener("webkitbeginfullscreen", begin);
      el.removeEventListener("webkitendfullscreen", end);
    };
  }, []);

  const selectSubtitle = (index: number) => {
    setMenu(null);
    if (!stream) return;
    // The show's next episodes start with it too.
    rememberTrack(user?.Id, item, stream.source.MediaStreams, "Subtitle", index);
    if (subtitleChange(stream, index) === "local") {
      setStream({ ...stream, subtitleIndex: index });
      reporter.updateStreams(stream.audioIndex, index);
    } else reload({ subtitleIndex: index }); // image/styled subtitles are burned in by the server
  };
  const selectAudio = (index: number) => {
    setMenu(null);
    if (stream) rememberTrack(user?.Id, item, stream.source.MediaStreams, "Audio", index);
    if (stream && index !== stream.audioIndex) reload({ audioIndex: index, subtitleIndex: stream.subtitleIndex });
  };
  const selectQuality = (bitrate: number) => {
    setMenu(null);
    saveQuality(bitrate);
    reload({ maxBitrate: bitrate, audioIndex: stream?.audioIndex, subtitleIndex: stream?.subtitleIndex });
  };
  const selectVersion = (sourceId: string) => {
    setMenu(null);
    if (!stream || sourceId === stream.source.Id) return;
    // Another edition's copy of this episode: play that one, and keep to its edition.
    const copy = stream.copyOf?.[sourceId];
    if (copy && props.playCopy) {
      if (item.SeriesId) chooseEdition(item.SeriesId, folderOf(stream.versions.find((v) => v.Id === sourceId)?.Path));
      props.playCopy(copy, Math.floor(positionNow()));
      return;
    }
    rememberVersion(item.Id, sourceId);
    // Another file has its own tracks: let the server pick by language preference again.
    reload({ mediaSourceId: sourceId, audioIndex: undefined, subtitleIndex: undefined, disableDirectPlay: false, compatibleAudio: false });
  };

  // ---- commands: tray, media keys, remote control ------------------------------------
  usePlayerCommands((c) => {
    const el = video.current;
    if (!el) return;
    switch (c.kind) {
      case "toggle":
        togglePlay();
        break;
      case "pause":
        if (syncRef.current) syncRef.current.pause();
        else el.pause();
        break;
      case "unpause":
        if (syncRef.current) syncRef.current.unpause();
        else el.play().catch(() => {});
        break;
      case "stop":
        exit();
        break;
      case "next":
        goNext();
        break;
      case "previous":
        goPrev();
        break;
      case "seek":
        userSeek(c.seconds);
        break;
      case "seekBy":
        seekBy(c.seconds);
        break;
      case "volume":
        el.volume = Math.min(1, Math.max(0, c.value));
        el.muted = false;
        break;
      case "mute":
        el.muted = c.muted ?? !el.muted;
        break;
      case "audio":
        selectAudio(c.index);
        break;
      case "subtitle":
        selectSubtitle(c.index);
        break;
    }
    poke();
  });

  // ---- skip segments & up next ----------------------------------------------------
  const nextIsFiller = useFillerIds(next?.SeriesId).has(next?.Id ?? "");
  const hiddenNext = useProtected(next);
  const name = useEpisodeTitle(next);
  const gap = episodeGap(item, next);
  const nextTitle = gap || (hiddenNext ? "Unwatched episode" : name);
  const activeSegment = activeSkip(segments, current);
  const upNext = useUpNext({
    video,
    next: sync ? null : next,
    onGroupEnd: sync ? () => (sync.hasNext ? sync.next() : exit()) : undefined,
    gap: !!gap,
    current,
    duration,
    playing,
    // Sleeping at the end of this one: it ends the player rather than moving on.
    autoplayEnabled: !gap && user?.Configuration?.EnableNextEpisodeAutoPlay !== false && !sleepAtEnd,
    playItem: props.playItem,
    exit,
  });
  // Skipping: intros and recaps get a card; the credits too (to the next episode, when
  // there is one) until Up Next takes over for the last seconds. S does whichever is showing.
  const credits = activeCredits(segments, current);
  // While a skip is being edited, the editor is the card.
  const skipCard = learning.editor ? undefined : (activeSegment ?? (credits && !(next && upNext.showUpNext && !sync) ? credits : undefined));
  const creditsToNext = Boolean(credits && next && !sync);
  const skipNow = useCallback(
    (segment: MediaSegment | undefined) => {
      if (segment?.Type === "Outro" && next && !syncRef.current) props.playItem(next);
      else if (segment) {
        seekTo(segment.EndTicks / TICKS_PER_SECOND);
        learning.skipped(segment);
      }
    },
    [next, props, seekTo, learning],
  );
  // Automatic skips (Settings → Skipping). Not in a Watch Together group: everyone's
  // player would jump at once.
  const autoSkip = useMemo(readAutoSkip, []);
  const autoSkipped = useRef(new Set<string>());
  useEffect(() => {
    // Not while a skip is being edited: finding its edges means playing through it.
    if (!playing || sync || !reachedStart.current || learning.editor) return;
    // A film's credits always play, also when a playlist goes on after it.
    const segment = autoSkipNow(segments, current, autoSkip, {
      hasNext: !gap && Boolean(next) && item.Type === "Episode" && !sleepAtEnd,
      done: autoSkipped.current,
    });
    if (!segment) return;
    autoSkipped.current.add(segment.Id);
    if (segment.Type === "Outro") {
      upNext.autoplayNext();
      return;
    }
    seekTo(segment.EndTicks / TICKS_PER_SECOND);
    const watch = { label: "Watch it", run: () => seekTo(segment.StartTicks / TICKS_PER_SECOND) };
    showToast(
      `Skipped the ${(segment.Label ?? segment.Type).toLowerCase()}`,
      segment.Source === "learned" ? [watch, { label: "Adjust", run: learning.adjust }] : watch,
    );
  }, [current, playing, sync, segments, autoSkip, next, upNext, seekTo, learning, sleepAtEnd, gap]);

  // useUpNext owns the ended event for both solo and group playback.

  // ---- keyboard & remote ----------------------------------------------------------
  const skipEditorKey = useMemo(readSkipEditorKey, []);
  /** Closed with a key: focus goes back to the button that opened it. */
  const closeMenu = () => {
    const buttons = [...(root.current?.querySelectorAll<HTMLElement>(".pc__menu-trigger") ?? [])].filter((b) => b.getClientRects().length > 0);
    const opener = buttons.find((b) => b.dataset.menu === menu) ?? buttons.find((b) => b.dataset.menu === (menu === "subtitle-style" ? "subtitles" : "more"));
    setMenu(null);
    opener?.focus();
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target.tagName === "INPUT") return;
      if (isBackKey(e)) {
        e.preventDefault();
        if (menu) closeMenu();
        else if (learning.editor) learning.close();
        else if (document.fullscreenElement && platform !== "tv") document.exitFullscreen();
        else exit();
        return;
      }
      const onControl = target.closest(".pc button, .seek, .pmenu, .skipedit");
      // With controls up on TV, the D-pad moves between controls.
      if (
        platform === "tv" &&
        visible &&
        onControl &&
        ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key) &&
        !target.classList.contains("seek")
      ) {
        const dir = ({ ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right" } as const)[e.key as "ArrowUp"];
        if (moveFocus(dir)) e.preventDefault();
        poke();
        return;
      }
      // In a menu, up and down go through its choices.
      if (target.closest(".pmenu") && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
        moveFocus(e.key === "ArrowUp" ? "up" : "down");
        e.preventDefault();
        return;
      }
      // Enter activates the focused control; Space always means play/pause, so it can
      // never trigger whichever button was clicked last (e.g. "previous episode").
      if (onControl && e.key === "Enter") {
        poke();
        return;
      }
      // The skip editor's shortcut (Settings → Skipping).
      if (e.key === skipEditorKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
        learning.toggleEditor(video.current?.currentTime ?? 0);
        e.preventDefault();
        poke();
        return;
      }
      switch (e.key) {
        case " ":
        case "k":
        case "Enter":
        case "MediaPlayPause":
          togglePlay();
          break;
        case "MediaPlay":
          if (syncRef.current) syncRef.current.unpause();
          else video.current?.play();
          break;
        case "MediaPause":
          if (syncRef.current) syncRef.current.pause();
          else video.current?.pause();
          break;
        case "ArrowLeft":
        case "j":
        case "MediaRewind":
          seekBy(-10);
          break;
        case "ArrowRight":
        case "l":
        case "MediaFastForward":
          seekBy(10);
          break;
        case "ArrowUp":
        case "ArrowDown":
          if (platform === "tv") {
            poke();
            root.current?.querySelector<HTMLElement>(".pc__play")?.focus();
          } else if (video.current) video.current.volume = Math.min(1, Math.max(0, video.current.volume + (e.key === "ArrowUp" ? 0.05 : -0.05)));
          break;
        case "?":
          setMenu(menu === "shortcuts" ? null : "shortcuts");
          break;
        case "f":
          toggleFullscreen();
          break;
        case "m":
          if (video.current) video.current.muted = !video.current.muted;
          break;
        case "c":
          if (stream) selectSubtitle(toggledSubtitle(stream));
          break;
        case "N":
        case "MediaTrackNext":
          goNext();
          break;
        case "P":
        case "MediaTrackPrevious":
          goPrev();
          break;
        case "s":
        case "S":
          // One key for every skip: the intro, the recap, the credits (to the next episode).
          if (skipCard) skipNow(skipCard);
          else if (creditsToNext || (upNext.showUpNext && next && !sync)) props.playItem(next);
          else return;
          break;
        case "PageUp": {
          const chapter = nextChapter(item.Chapters, video.current?.currentTime ?? 0);
          if (chapter === undefined) return;
          userSeek(chapter);
          break;
        }
        default:
          return;
      }
      e.preventDefault();
      poke();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  useOsControls({ video, item, next, prev, duration, error });

  // Mouse clicks shouldn't leave a button focused for the keyboard shortcuts to hit.
  // Remote and keyboard users keep focus where they put it.
  const releaseFocus = (e: React.MouseEvent) => {
    if (platform === "tv") return;
    const button = (e.target as HTMLElement).closest("button");
    if (button && !button.closest(".pmenu")) button.blur();
  };

  // ---- touch: tap toggles controls, double-tap sides to seek ------------------------
  const lastTap = useRef(0);
  const onSurfaceClick = (e: React.MouseEvent) => {
    if (platform === "mobile") {
      const now = Date.now();
      const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
      const x = (e.clientX - rect.left) / rect.width;
      if (now - lastTap.current < 300 && (x < 0.35 || x > 0.65)) {
        seekBy(x < 0.35 ? -10 : 10);
        notice(x < 0.35 ? "−10 seconds" : "+10 seconds");
      } else if (visible) setVisible(false);
      else poke();
      lastTap.current = now;
      return;
    }
    togglePlay();
    poke();
  };

  const copyDiagnostics = async () => {
    setMenu(null);
    notice((await copyText(await buildDiagnostics())) ? "Diagnostics copied" : "Couldn't copy here");
  };

  const cueSize = { ["--cue-scale" as string]: subtitleStyle.size };

  if (error) {
    return (
      <PlaybackError
        message={error}
        onBack={exit}
        onRetry={
          stream
            ? () => {
                setError(null);
                reload({ disableDirectPlay: true });
              }
            : undefined
        }
      />
    );
  }

  return (
    <div
      ref={root}
      className={`player ${visible ? "is-ui" : "is-idle"} ${playing ? "is-playing" : "is-paused"} ${nativeFullscreen ? "is-native-fs" : ""}`}
      onPointerMove={(e) => e.pointerType === "mouse" && poke()}
      data-nav-trap
      data-own-keys
    >
      <video
        ref={video}
        className="player__video"
        playsInline
        crossOrigin="anonymous"
        preload="auto"
        onClick={onSurfaceClick}
        onDoubleClick={() => platform === "desktop" && toggleFullscreen()}
      >
        {stream?.textTracks.map((t) => (
          <track key={`${stream.playSessionId}-${t.index}`} kind="subtitles" src={t.url} label={t.label} srcLang={t.language ?? ""} />
        ))}
      </video>

      {subs.assTrack && stream && (
        <canvas key={`${stream.playSessionId}-${subs.assTrack.index}`} ref={subs.assCanvas} className="player__ass" aria-hidden="true" />
      )}

      {menu === "subtitle-style" && !subs.cueHtml.length && (
        <div className="player__cues" data-back={subtitleStyle.back} data-colour={subtitleStyle.colour} style={cueSize}>
          <span className="player__cue">Subtitles look like this.</span>
        </div>
      )}
      {subs.cueHtml.length > 0 && (
        <div className="player__cues" aria-live="off" data-back={subtitleStyle.back} data-colour={subtitleStyle.colour} style={cueSize}>
          {subs.cueHtml.map((frag, i) => (
            <span
              key={i}
              className="player__cue"
              ref={(el) => {
                if (el) el.replaceChildren(frag.cloneNode(true));
              }}
            />
          ))}
        </div>
      )}

      {pauseInfo && !upNext.stillWatching && <PauseInfo item={item} />}

      {loading && (
        <div className="player__loading">
          {landscapeImage(item, 1280) && !playing && current === 0 ? (
            <div className="player__poster">
              <Artwork image={landscapeImage(item, 1280)} alt="" eager />
            </div>
          ) : null}
          <div className="spinner">
            <span />
          </div>
        </div>
      )}

      <TopBar
        item={item}
        canCast={canCast}
        menu={menu}
        setMenu={setMenu}
        onBack={exit}
        onMouseUp={releaseFocus}
        badge={
          sync && (
            <span className="pc__together" title={sync.group.Participants.join(", ")}>
              <Icon name="users" size={16} /> {sync.group.GroupName} · {sync.group.Participants.length}
            </span>
          )
        }
      />

      {/* It shares its corner with the menus; S still works while one is open. */}
      {skipCard && !menu && !upNext.stillWatching && (
        <SkipCard
          key={skipCard.Id}
          label={skipLabel(skipCard.Type, skipCard.Label)}
          progress={(current - skipCard.StartTicks / TICKS_PER_SECOND) / ((skipCard.EndTicks - skipCard.StartTicks) / TICKS_PER_SECOND)}
          keyHint={platform === "desktop"}
          onSkip={() => skipNow(skipCard)}
        />
      )}

      {learning.editor && (
        <SkipEditor
          key={`${learning.editor.mode}-${learning.editor.range.start}-${learning.editor.range.end}`}
          state={learning.editor}
          duration={duration}
          currentTime={() => video.current?.currentTime ?? 0}
          onSeek={seekTo}
          onSave={learning.save}
          onForget={learning.forget}
          onClose={learning.close}
        />
      )}

      {upNext.stillWatching && next && (
        <div className="upnext upnext--still fade-in" role="dialog" aria-label="Still watching?">
          <div className="upnext__text">
            <span className="eyebrow">Paused</span>
            <span className="upnext__title">{gap ? "Episode gap" : "Are you still watching?"}</span>
            <span className="upnext__code">
              Next: {nextCode(next, item)} · {nextTitle}
            </span>
            <div className="upnext__actions">
              <button className="btn btn--primary btn--sm" autoFocus onClick={upNext.keepWatching}>
                <Icon name="play" size={14} /> Keep watching
              </button>
              <button className="btn btn--ghost btn--sm" onClick={exit}>
                Stop
              </button>
            </div>
          </div>
        </div>
      )}

      {upNext.showUpNext && next && !upNext.stillWatching && (
        <div className="upnext fade-in" role="dialog" aria-label="Up next">
          <div className="upnext__thumb">
            <Artwork image={hiddenNext ? null : landscapeImage(next, 480)} alt="" />
          </div>
          <div className="upnext__text">
            <span className="eyebrow">Up next{upNext.countdown !== null ? ` · ${upNext.countdown}s` : ""}</span>
            <span className="upnext__title">{nextTitle}</span>
            <span className="upnext__code">
              {nextCode(next, item)}
              {nextIsFiller && <FillerBadge />}
            </span>
            <div className="upnext__actions">
              <button className="btn btn--primary btn--sm" onClick={() => props.playItem(next)} autoFocus>
                <Icon name="play" size={14} /> {gap ? "Continue anyway" : next.Type === "Episode" ? "Next episode" : "Play next"}
                {platform === "desktop" && <kbd className="kbd">S</kbd>}
              </button>
              <button className="btn btn--ghost btn--sm" onClick={upNext.dismiss}>
                Dismiss
              </button>
            </div>
          </div>
        </div>
      )}

      <BottomBar
        item={item}
        stream={stream}
        platform={platform}
        menu={menu}
        setMenu={setMenu}
        current={current}
        duration={duration}
        buffered={buffered}
        playing={playing}
        volume={volume}
        muted={muted}
        rate={rate}
        quality={readQuality(QUALITY_OPTIONS[0].bitrate)}
        fullscreen={fullscreen}
        hasPrev={Boolean(sync ? sync.hasPrevious : prev)}
        hasNext={Boolean(sync ? sync.hasNext : next)}
        subOffset={subs.subOffset}
        setSubOffset={subs.setSubOffset}
        subtitlesAdjustable={Boolean(subs.textTrack || subs.assTrack)}
        onMouseUp={releaseFocus}
        onSeek={userSeek}
        onScrub={setScrubbing}
        onSeekBy={seekBy}
        onTogglePlay={togglePlay}
        onPrev={goPrev}
        onNext={goNext}
        onToggleMute={() => video.current && (video.current.muted = !video.current.muted)}
        onVolume={(v) => {
          if (!video.current) return;
          video.current.volume = v;
          video.current.muted = false;
        }}
        onSubtitle={selectSubtitle}
        onAudio={selectAudio}
        onSpeed={(r) => {
          setRate(r);
          if (!sync) saveRate(r);
          if (video.current) video.current.playbackRate = r;
          setMenu(null);
        }}
        onQuality={selectQuality}
        onVersion={selectVersion}
        sound={sound}
        soundSupported={soundSupported}
        onSound={(patch) =>
          setSound((s) => {
            const next = { ...s, ...patch };
            saveSound(next);
            return next;
          })
        }
        subtitleStyle={subtitleStyle}
        subtitlesOurs={Boolean(subs.textTrack)}
        onSubtitleStyle={(patch: Partial<SubtitleStyle>) => {
          const next = { ...subtitleStyle, ...patch };
          setSubtitleStyle(next);
          saveSubtitleStyle(next);
        }}
        onEpisode={sync || props.offline ? undefined : props.playEpisode}
        sleep={sync ? null : sleep}
        onSleep={sync ? undefined : setSleepTimer}
        onPip={document.pictureInPictureEnabled && platform !== "tv" ? () => video.current?.requestPictureInPicture().catch(() => {}) : undefined}
        onFullscreen={toggleFullscreen}
      />

      {menu === "cast" && canCast && <CastMenu onPick={castTo} onClose={() => setMenu(null)} />}
      {menu === "info" && stream && <PlaybackInfo stream={stream} onCopyDiagnostics={copyDiagnostics} />}

      <ToastHost />
    </div>
  );
}

/**
 * The skip card: appears as an intro, recap or the credits start, fills as the part plays
 * out, and takes focus so OK on a remote presses it.
 */
function SkipCard({ label, progress, keyHint, onSkip }: { label: string; progress: number; keyHint: boolean; onSkip: () => void }) {
  return (
    <button className="player__skip fade-in" onClick={onSkip} data-autofocus>
      <span className="player__skip-fill" style={{ transform: `scaleX(${Math.min(1, Math.max(0, progress))})` }} aria-hidden="true" />
      <span className="player__skip-label">{label}</span>
      <Icon name="skipNext" size={16} />
      {keyHint && <kbd className="kbd">S</kbd>}
    </button>
  );
}
