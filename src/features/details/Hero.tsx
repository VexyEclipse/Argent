import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { useFilmGroups } from "@/api/filmCopies";
import { getItemFull } from "@/api/jellyfin";
import type { BaseItem, MediaStream } from "@/api/types";
import { backdropImage, logoImage, posterImage } from "@/api/images";
import { endsAt, formatClock, formatRuntime, plainText, progressOf, seasonCountLabel, yearRange, TICKS_PER_SECOND } from "@/api/format";
import { Artwork } from "@/components/Artwork";
import { useArtTone } from "@/components/artTone";
import { blurHashToDataUrl } from "@/components/blurhash";
import { Button } from "@/components/Button";
import { Icon } from "@/components/Icon";
import { useAuth } from "@/auth/AuthProvider";
import { openMenu } from "@/features/manage/store";
import { useRatings } from "@/features/ratings/prefs";
import { useRateDialog } from "@/features/ratings/RatePrompt";
import { canWatchlist, useWatchlistToggle } from "@/features/watchlist/store";
import { canRemind, useReminder } from "@/features/upcoming/reminders";
import { rememberedVersion, rememberVersion } from "@/features/player/prefs";
import { pickSource, versionOption } from "@/features/player/streamPlan";
import { DownloadButton } from "@/features/downloads/DownloadButton";
import { Lingers } from "@/components/Lingers";
import { TrailerModal, useTrailer } from "./Trailer";
import { useItemActions } from "./useItemActions";

function videoBadge(streams: MediaStream[] = []): string[] {
  const badges: string[] = [];
  const video = streams.find((s) => s.Type === "Video");
  if (video?.Width) {
    // A 4:3 picture is narrow for its height (1440×1080 is HD).
    const width = Math.max(video.Width, Math.round((video.Height ?? 0) * (16 / 9)));
    if (width >= 3800) badges.push("4K");
    else if (width >= 1900) badges.push("HD");
    else badges.push("SD");
  }
  if (video?.VideoRangeType && !/SDR/i.test(video.VideoRangeType)) badges.push(/DOVI/i.test(video.VideoRangeType) ? "Dolby Vision" : "HDR");
  const audio = streams.filter((s) => s.Type === "Audio");
  if (audio.some((a) => /atmos/i.test(a.DisplayTitle ?? ""))) badges.push("Atmos");
  else if (audio.some((a) => (a.Channels ?? 0) >= 6)) badges.push(audio.some((a) => (a.Channels ?? 0) >= 8) ? "7.1" : "5.1");
  if (streams.some((s) => s.Type === "Subtitle")) badges.push("CC");
  return badges;
}

interface HeroProps {
  item: BaseItem;
  /** Item to play when the primary button is pressed (series → next episode). */
  playTarget?: BaseItem | null;
  playLabel?: string;
  eyebrow?: ReactNode;
  showPoster?: boolean;
  extraActions?: ReactNode;
  /** A show's real seasons (see seasonTotal); nothing is shown until it's known. */
  seasonCount?: number;
  children?: ReactNode;
}

/** The overview, clamped to a few lines. When there is more, a button shows the rest. */
function Overview({ text }: { text: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [clamped, setClamped] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || expanded) return;
    const measure = () => setClamped(el.scrollHeight > el.clientHeight + 1);
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, [text, expanded]);
  return (
    <>
      <p ref={ref} className={`hero__overview ${expanded ? "is-expanded" : ""}`}>
        {text}
      </p>
      {(clamped || expanded) && (
        <button className="hero__more" onClick={() => setExpanded((open) => !open)} aria-expanded={expanded}>
          {expanded ? "Less" : "More"}
        </button>
      )}
    </>
  );
}

export function Hero({ item, playTarget, playLabel, eyebrow, showPoster = true, extraActions, seasonCount, children }: HeroProps) {
  const navigate = useNavigate();
  const { isAdmin } = useAuth();
  const watchlist = useWatchlistToggle(item);
  const reminder = useReminder(canRemind(item) ? item : undefined);
  const [trailerOpen, setTrailerOpen] = useState(false);
  const trailer = useTrailer(item);
  const ratings = useRatings();
  const rateDialog = useRateDialog();
  const rateable = item.Type === "Movie" || item.Type === "Series";
  const mine = rateable ? ratings.ratings[item.Id] : undefined;
  const backdrop = backdropImage(item, 1920);
  const logo = logoImage(item, 700);
  const poster = posterImage(item, 400);
  const target = playTarget === undefined ? item : playTarget;
  const progress = target ? progressOf(target) : 0;
  const resumeTicks = target?.UserData?.PlaybackPositionTicks ?? 0;
  const canResume = progress > 0 && progress < 98;
  const placeholder = blurHashToDataUrl(backdrop?.blurHash);
  const tone = useArtTone(backdrop?.blurHash);
  // A title with several files (4K and 1080p, theatrical and extended) plays the one chosen here.
  // So does one that's in the library twice: the other copy's files are versions too.
  const groups = useFilmGroups(item.Type === "Movie");
  const others = (item.Type === "Movie" && groups.get(item.Id)?.filter((id) => id !== item.Id)) || [];
  const copies = useQuery({
    queryKey: ["film-copies", others],
    queryFn: () => Promise.all(others.map((id) => getItemFull(id))),
    enabled: others.length > 0,
    staleTime: 5 * 60_000,
  });
  const actions = useItemActions(item, others);
  const versions = target === item ? [...(item.MediaSources ?? []), ...(copies.data ?? []).flatMap((c) => c.MediaSources ?? [])] : [];
  const [versionId, setVersionId] = useState(() => rememberedVersion(item.Id));
  const version = pickSource(versions, versionId);
  const streams = (version ?? item.MediaSources?.[0])?.MediaStreams ?? item.MediaStreams;
  const playUrl = (fromStart: boolean) => {
    const query = [fromStart && "start=0", versions.length > 1 && version && `version=${version.Id}`].filter(Boolean).join("&");
    // Another copy's file plays as that copy.
    const from = copies.data?.find((c) => c.MediaSources?.some((s) => s.Id === version?.Id));
    return `/play/${(from ?? target)!.Id}${query ? `?${query}` : ""}`;
  };

  const overview = plainText(item.Overview);
  const meta: ReactNode[] = [];
  const years = yearRange(item);
  if (years) meta.push(years);
  if (item.OfficialRating) meta.push(<span className="cert">{item.OfficialRating}</span>);
  // Jellyfin's own count (ChildCount) takes in Specials and folders that aren't seasons.
  if (item.Type === "Series") {
    if (seasonCount) meta.push(seasonCountLabel(seasonCount));
  } else if (item.RunTimeTicks) meta.push(formatRuntime(item.RunTimeTicks));
  if (typeof item.CommunityRating === "number")
    meta.push(
      <span className="hero__rating">
        <Icon name="star" size={13} /> {item.CommunityRating.toFixed(1)}
      </span>,
    );
  if (mine)
    meta.push(
      <span className="hero__rating hero__rating--mine" title="Your rating">
        <Icon name="star" size={13} /> {mine.stars}/10 yours
      </span>,
    );
  if (typeof item.CriticRating === "number") meta.push(<span className="hero__rating">{item.CriticRating}% critics</span>);
  if (item.RunTimeTicks && item.Type !== "Series") meta.push(`Ends at ${endsAt(item.RunTimeTicks, canResume ? resumeTicks : 0)}`);

  const badges = videoBadge(streams);

  return (
    <section
      className={`hero ${backdrop ? "" : "hero--bare"}`}
      style={tone}
      onContextMenu={
        isAdmin
          ? (e) => {
              // Right-clicking the page header manages the title itself.
              if ((e.target as HTMLElement).closest("a, input, textarea")) return;
              e.preventDefault();
              openMenu(item, { x: e.clientX, y: e.clientY }, false, undefined, true);
            }
          : undefined
      }
    >
      <div className="hero__backdrop" style={placeholder ? { backgroundImage: `url("${placeholder}")` } : undefined}>
        {backdrop && <img src={backdrop.url} alt="" />}
      </div>
      <div className="hero__shade" />
      <div className="hero__inner">
        {showPoster && poster && (
          <div className="hero__poster">
            <Artwork image={poster} alt={`${item.Name} poster`} eager />
          </div>
        )}
        <div className="hero__content">
          {eyebrow && <div className="hero__eyebrow eyebrow">{eyebrow}</div>}
          {logo && item.Type !== "Episode" ? (
            <h1 className="hero__logo">
              <img src={logo.url} alt={item.Name} />
            </h1>
          ) : (
            <h1 className="hero__title">{item.Name}</h1>
          )}
          {item.OriginalTitle && item.OriginalTitle !== item.Name && <div className="hero__original">{item.OriginalTitle}</div>}
          <div className="hero__meta">
            {meta.map((m, i) => (
              <span className="hero__meta-item" key={i}>
                {m}
              </span>
            ))}
            {badges.length > 0 && (
              <span className="hero__badges">
                {badges.map((b) => (
                  <span key={b} className="badge">
                    {b}
                  </span>
                ))}
              </span>
            )}
          </div>
          {item.GenreItems?.length ? (
            <div className="hero__genres">
              {item.GenreItems.map((g) => (
                <Link key={g.Id} to={`/genre/${g.Id}`}>
                  {g.Name}
                </Link>
              ))}
            </div>
          ) : null}
          {item.Taglines?.[0] && <p className="hero__tagline">{item.Taglines[0]}</p>}
          {overview && <Overview key={item.Id} text={overview} />}

          <div className="hero__actions">
            {target && (
              <Button variant="primary" size="lg" icon="play" onClick={() => navigate(playUrl(!canResume))} data-autofocus>
                {playLabel ?? (canResume ? `Resume ${formatClock(resumeTicks / TICKS_PER_SECOND)}` : "Play")}
              </Button>
            )}
            {target && canResume && (
              <Button variant="secondary" size="lg" onClick={() => navigate(playUrl(true))}>
                From start
              </Button>
            )}
            {trailer && (
              <Button variant="secondary" size="lg" icon="film" onClick={() => setTrailerOpen(true)}>
                Trailer
              </Button>
            )}
            <Button
              variant="icon"
              size="lg"
              icon={actions.isPlayed ? "check" : "eye"}
              active={actions.isPlayed}
              onClick={actions.togglePlayed}
              aria-label={actions.isPlayed ? "Mark unwatched" : "Mark watched"}
              title={actions.isPlayed ? "Watched" : "Mark watched"}
              data-label="Watched"
            />
            {canWatchlist(item) && (
              <Button
                variant="icon"
                size="lg"
                icon={watchlist.on ? "bookmarkFilled" : "bookmark"}
                active={watchlist.on}
                onClick={watchlist.toggle}
                aria-label={watchlist.on ? "Remove from watchlist" : "Add to watchlist"}
                title={watchlist.on ? "On your watchlist" : "Add to watchlist"}
                data-label="Watchlist"
              />
            )}
            {canRemind(item) && (
              <Button
                variant="icon"
                size="lg"
                icon={reminder.on ? "bellFilled" : "bell"}
                active={reminder.on}
                onClick={reminder.toggle}
                aria-label={reminder.on ? "Turn off the reminder" : "Remind me about new episodes"}
                title={reminder.on ? "Reminder on: you'll hear when new episodes arrive" : "Remind me when new episodes arrive"}
                data-label="Remind me"
              />
            )}
            <Button
              variant="icon"
              size="lg"
              icon={actions.isFavorite ? "heartFilled" : "heart"}
              active={actions.isFavorite}
              onClick={actions.toggleFavorite}
              aria-label={actions.isFavorite ? "Remove from favourites" : "Add to favourites"}
              title="Favourite"
              data-label="Favourite"
            />
            {rateable && (
              <Button
                variant="icon"
                size="lg"
                icon={mine ? "star" : "starOutline"}
                active={Boolean(mine)}
                onClick={() => rateDialog.open({ id: item.Id, name: item.Name, type: item.Type === "Series" ? "Series" : "Movie" })}
                aria-label={mine ? `Your rating: ${mine.stars} out of 10. Change it` : "Rate"}
                title={mine ? `Your rating: ${mine.stars}/10` : "Rate"}
                data-label={mine ? `${mine.stars}/10` : "Rate"}
              />
            )}
            <DownloadButton item={item} />
            {extraActions}
            {isAdmin && (
              <Button
                variant="icon"
                size="lg"
                icon="more"
                onClick={(e) => {
                  const r = e.currentTarget.getBoundingClientRect();
                  openMenu(item, { x: r.left, y: r.bottom + 8 }, true, undefined, true);
                }}
                aria-label="More actions"
                aria-haspopup="menu"
                title="More"
                data-label="More"
              />
            )}
          </div>
          {versions.length > 1 && version && (
            <label className="hero__version">
              <span className="hero__version-label">
                <Icon name="layers" size={15} /> Version
              </span>
              <select
                className="select select--compact"
                value={version.Id}
                onChange={(e) => {
                  setVersionId(e.target.value);
                  rememberVersion(item.Id, e.target.value);
                }}
              >
                {versions.map((v, i) => {
                  const { label, detail } = versionOption(v, i);
                  return (
                    <option key={v.Id} value={v.Id}>
                      {detail ? `${label} — ${detail}` : label}
                    </option>
                  );
                })}
              </select>
            </label>
          )}
          {canResume && (
            <div className="hero__progress" aria-label={`${Math.round(progress)}% watched`}>
              <span style={{ width: `${progress}%` }} />
            </div>
          )}
          {children}
        </div>
      </div>
      <Lingers when={trailerOpen && trailer}>{(trailer) => <TrailerModal trailer={trailer} title={item.Name} onClose={() => setTrailerOpen(false)} />}</Lingers>
      {rateDialog.dialog}
    </section>
  );
}
