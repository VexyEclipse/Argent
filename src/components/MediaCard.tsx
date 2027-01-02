import { useProtected } from "@/features/hub/state";
import { memo, useRef, useSyncExternalStore, type KeyboardEvent, type MouseEvent, type TouchEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router";
import type { BaseItem } from "@/api/types";
import { landscapeImage, plainImage, posterImage } from "@/api/images";
import { hasCopies, inLibraryPath, rowOf, subscribeCopies, unwatchedCount } from "@/api/duplicates";
import { cardSubtitle, plainText, progressOf } from "@/api/format";
import { getEpisodes, getLibraryRoots } from "@/api/jellyfin";
import { useAuth } from "@/auth/AuthProvider";
import { openMenu, toggleSelected, useIsSelected, useSelecting } from "@/features/manage/store";
import { usePosterScore } from "@/features/ratings/prefs";
import { canWatchlist, useWatchlistToggle } from "@/features/watchlist/store";
import { useNewBadge } from "@/features/upcoming/newBadges";
import { useReminder } from "@/features/upcoming/reminders";
import { useRestriction } from "@/features/vault/store";
import { hoverEnter, hoverLeave, openSheet, setSpotlight, usePreviewPrefs } from "@/features/previews/store";
import { usePlatform } from "@/platform/platform";
import { Artwork } from "./Artwork";
import { Icon } from "./Icon";

export type CardVariant = "poster" | "landscape";

interface Props {
  item: BaseItem;
  variant?: CardVariant;
  /** Overrides the default subtitle (year / series · episode). */
  subtitle?: string;
  /** Small explanatory caption, e.g. why something was recommended. */
  caption?: string;
  showProgress?: boolean;
  /** Clicking the card starts playback (Continue Watching, Next Up). */
  playOnClick?: boolean;
  showOverview?: boolean;
  /** Added to the play address ("clip=1"). */
  playQuery?: string;
  onDismiss?: (item: BaseItem) => void;
  /** What the dismiss button does, for its label ("Not interested" by default). */
  dismissLabel?: string;
  eager?: boolean;
  /** Your own 1–10 score, shown as a corner badge. */
  rating?: number;
  /** No play button (the card is about something that hasn't aired yet). */
  noPlay?: boolean;
  /** A "Remind me" bell (Coming Up). */
  remind?: boolean;
  /** No preview on hover, focus or hold (Continue Watching, Next Up: you know what these are). */
  noPreview?: boolean;
  /** Landscape cards with their name over the picture: a picture without the title printed on it. */
  plain?: boolean;
}

/**
 * A show's unwatched episodes. Jellyfin counts every copy of an episode, so for a show
 * known to have copies the count comes from its merged episode list (the one the show's
 * page uses); for any other show, Jellyfin's own number.
 */
function useUnwatched(item: BaseItem): number | undefined {
  const series = item.Type === "Series";
  const copies = useSyncExternalStore(subscribeCopies, () => series && hasCopies(item.Id));
  const episodes = useQuery({
    queryKey: ["episodes", item.Id, "all"],
    queryFn: () => getEpisodes(item.Id).then((r) => r.Items),
    enabled: copies,
    staleTime: 60_000,
  });
  if (!series) return undefined;
  return copies && episodes.data ? unwatchedCount(episodes.data) : item.UserData?.UnplayedItemCount;
}

/**
 * The copy of an episode that the show's episode list shows. Jellyfin's own rows (Next Up,
 * Continue Watching, Recently Added) can hand over a copy left behind by a removed folder,
 * whose picture is gone; for an episode like that, or one of a show known to have copies,
 * the card shows the copy in the library instead.
 */
function useShownCopy(item: BaseItem): BaseItem {
  const episode = item.Type === "Episode" && Boolean(item.SeriesId);
  const known = useSyncExternalStore(subscribeCopies, () => episode && hasCopies(item.SeriesId!));
  const roots = useQuery({ queryKey: ["library-roots"], queryFn: getLibraryRoots, enabled: episode && Boolean(item.Path), staleTime: Infinity });
  const leftOver = episode && inLibraryPath(item.Path, roots.data ?? null) === false;
  const list = useQuery({
    queryKey: ["episodes", item.SeriesId, "all"],
    queryFn: () => getEpisodes(item.SeriesId!).then((r) => r.Items),
    enabled: known || leftOver,
    staleTime: 60_000,
  });
  if (!list.data) return item;
  return rowOf(list.data, item.Id) ?? item;
}

export function detailsPath(item: Pick<BaseItem, "Id" | "Type">): string {
  if (item.Type === "Person") return `/person/${item.Id}`;
  if (item.Type === "Genre") return `/genre/${item.Id}`;
  return `/details/${item.Id}`;
}

/** Where Play goes. A playlist plays on through itself. */
export const playPathOf = (item: Pick<BaseItem, "Id" | "Type">): string => `/play/${item.Id}${item.Type === "Playlist" ? `?list=${item.Id}` : ""}`;

export const MediaCard = memo(function MediaCard({
  item,
  variant = "poster",
  subtitle,
  caption,
  showProgress = true,
  playOnClick,
  showOverview,
  playQuery,
  onDismiss,
  dismissLabel = "Not interested",
  eager,
  rating,
  noPlay,
  remind,
  noPreview,
  plain,
}: Props) {
  const navigate = useNavigate();
  // What the card shows and opens; `item` stays what the row was given (for dismissing it).
  const original = useShownCopy(item);
  const safe = useProtected(original);
  const shown = safe ? { ...original, Name: "Episode " + (original.IndexNumber ?? ""), Overview: undefined } : original;
  const myScore = usePosterScore(item.Id);
  const watchlist = useWatchlistToggle(item);
  const score = rating ?? myScore;
  const fresh = useNewBadge(item.Type === "Series" ? item.Id : "");
  // An upcoming episode's reminder is for its show.
  const reminder = useReminder(
    !remind ? undefined : item.Type === "Episode" && item.SeriesId ? { Id: item.SeriesId, Name: item.SeriesName ?? item.Name, Type: "Series" } : item,
  );
  const image = safe ? null : variant === "poster" ? posterImage(shown, 360) : plain ? plainImage(shown, 640) : landscapeImage(shown, 640);
  const progress = showProgress ? progressOf(shown) : 0;
  const played = shown.UserData?.Played;
  const unplayed = useUnwatched(item);
  const title = shown.Type === "Episode" && variant === "landscape" ? shown.Name : shown.SeriesName && variant === "poster" ? shown.SeriesName : shown.Name;
  const sub = subtitle ?? (shown.Type === "Episode" && variant === "poster" ? shown.Name : cardSubtitle(shown));
  const playPath = playQuery ? `/play/${shown.Id}?${playQuery}` : playPathOf(shown);
  const to = playOnClick ? playPath : detailsPath(shown);
  // Series and collections resolve to the right episode or film in the player.
  // Virtual items (upcoming or missing episodes) have nothing to play yet.
  const playable = !noPlay && item.Type !== "Person" && item.Type !== "Genre" && item.LocationType !== "Virtual";
  // Right-click for the title's menu. Administrators can also select several.
  const { isAdmin } = useAuth();
  const hasMenu = item.Type !== "Person" && item.Type !== "Genre" && item.LocationType !== "Virtual";
  const selecting = useSelecting() && isAdmin && hasMenu;
  const selected = useIsSelected(item.Id);
  // Administrators: a lock on titles hidden from someone.
  const restricted = useRestriction(item.Id);

  // Previews: hover on a desktop, focus on a TV (home only), press and hold on a phone.
  const platform = usePlatform();
  const previews = usePreviewPrefs().enabled && !safe && !noPreview && item.Type !== "Person" && item.Type !== "Genre" && !selecting;
  const cardRef = useRef<HTMLDivElement>(null);
  const press = useRef<{ timer: number; x: number; y: number; fired: boolean }>({ timer: 0, x: 0, y: 0, fired: false });

  const onMouseEnter = () => {
    if (!previews || platform !== "desktop" || !cardRef.current || !window.matchMedia?.("(hover: hover) and (pointer: fine)").matches) return;
    hoverEnter({ item: shown, anchor: cardRef.current, variant, remind, noPlay });
  };
  const onMouseLeave = () => {
    if (platform === "desktop") hoverLeave();
  };
  const onFocus = () => {
    if (platform !== "tv" || !cardRef.current?.closest(".home__rows")) return;
    // A card without a preview takes the spotlight down rather than leaving the last one up.
    setSpotlight(previews ? shown : null);
  };
  const onTouchStart = (event: TouchEvent) => {
    if (platform !== "mobile" || !(previews || hasMenu) || (event.target as Element).closest(".card__more")) return;
    const t = event.touches[0];
    window.clearTimeout(press.current.timer);
    press.current = {
      x: t.clientX,
      y: t.clientY,
      fired: false,
      timer: window.setTimeout(() => {
        press.current.fired = true;
        navigator.vibrate?.(8);
        if (previews) openSheet(shown);
        else menuAt({ x: t.clientX, y: t.clientY });
      }, 450),
    };
  };
  const onTouchMove = (event: TouchEvent) => {
    const t = event.touches[0];
    if (Math.hypot(t.clientX - press.current.x, t.clientY - press.current.y) > 10) window.clearTimeout(press.current.timer);
  };
  const endPress = () => window.clearTimeout(press.current.timer);

  // A TV remote has no right button: holding OK opens the menu, so a press opens the card
  // when it's let go.
  const okHeld = useRef(0);
  const onKeyDown = (event: KeyboardEvent) => {
    if (platform !== "tv" || !hasMenu || event.key !== "Enter" || !(event.target as Element).closest(".card__link")) return;
    event.preventDefault();
    if (event.repeat || okHeld.current) return;
    okHeld.current = window.setTimeout(() => {
      okHeld.current = 0;
      const r = cardRef.current?.getBoundingClientRect();
      if (r) menuAt({ x: r.left + r.width / 3, y: r.top + 24 });
    }, 550);
  };
  const onKeyUp = (event: KeyboardEvent) => {
    if (event.key !== "Enter" || !okHeld.current) return;
    letGo();
    (event.target as Element).closest<HTMLElement>(".card__link")?.click();
  };
  const letGo = () => {
    window.clearTimeout(okHeld.current);
    okHeld.current = 0;
  };

  const onContextMenu = (event: MouseEvent) => {
    // On a phone, holding a card opens its preview (which has the management menu too).
    if (platform === "mobile" && previews) {
      event.preventDefault();
      return;
    }
    if (!hasMenu) return;
    event.preventDefault();
    if (selecting) toggleSelected(item);
    else menuAt({ x: event.clientX, y: event.clientY });
  };
  // Taking it out of the row is in the menu too, for phones and TVs, where the card has no "×".
  const menuAt = (at: { x: number; y: number }, fromButton = false) =>
    openMenu(shown, at, fromButton, onDismiss && [{ id: "dismiss", label: dismissLabel, icon: "close", run: () => onDismiss(item) }]);

  // While selecting, a click picks the card instead of opening it. After a press that
  // opened a preview, the lift isn't a click.
  const onClickCapture = (event: MouseEvent) => {
    if (press.current.fired) {
      press.current.fired = false;
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (!selecting) return;
    event.preventDefault();
    event.stopPropagation();
    toggleSelected(item);
  };

  const openMore = (event: MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    const r = event.currentTarget.getBoundingClientRect();
    menuAt({ x: r.right, y: r.bottom }, true);
  };

  const dismiss = (event: MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    onDismiss?.(item);
  };

  const toggleReminder = (event: MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    reminder.toggle();
  };

  const toggleWatchlist = (event: MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    watchlist.toggle();
  };

  const play = (event: MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    navigate(playPath);
  };

  return (
    <div
      ref={cardRef}
      className={`card card--${variant} ${onDismiss && platform === "mobile" ? "has-more" : ""} ${previews && platform === "desktop" ? "has-preview" : ""} ${selecting ? "is-selectable" : ""} ${selecting && selected ? "is-selected" : ""}`}
      onContextMenu={onContextMenu}
      onClickCapture={onClickCapture}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      onFocus={onFocus}
      onBlur={letGo}
      onKeyDown={onKeyDown}
      onKeyUp={onKeyUp}
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
      onTouchEnd={endPress}
      onTouchCancel={endPress}
    >
      <Link
        to={to}
        className="card__link"
        title={previews && platform === "desktop" ? undefined : shown.Name}
        aria-label={[
          title,
          sub,
          caption,
          played ? "Watched" : unplayed ? unplayed + " unwatched" : "",
          score ? "Rated " + score + " out of 10" : "",
          progress > 0 && progress < 100 ? Math.round(progress) + "% watched" : "",
        ]
          .filter(Boolean)
          .join(" · ")}
        aria-pressed={selecting ? selected : undefined}
      >
        <div className="card__media">
          {selecting && (
            <span className="card__select" aria-hidden="true">
              <Icon name="check" size={15} />
            </span>
          )}
          <Artwork image={image} alt="" fallbackLabel={shown.Name} eager={eager} />
          <div className="card__veil" />
          {played && (
            <span className="card__badge card__badge--played" aria-label="Watched">
              <Icon name="check" size={14} />
            </span>
          )}
          {!played && unplayed ? <span className="card__badge">{unplayed}</span> : null}
          {score ? (
            <span className="card__badge card__badge--rating" aria-label={`Your rating ${score} out of 10`}>
              <Icon name="star" size={11} /> {score}
            </span>
          ) : null}
          {fresh && <span className="card__new">{fresh}</span>}
          {restricted > 0 && !selecting && (
            <span
              className="card__lock"
              title={`Hidden from ${restricted === 1 ? "1 person" : `${restricted} people`}`}
              aria-label={`Hidden from ${restricted === 1 ? "1 person" : `${restricted} people`}`}
            >
              <Icon name="lock" size={13} />
            </span>
          )}
          {progress > 0 && progress < 100 && (
            <span className="card__progress" aria-label={`${Math.round(progress)}% watched`}>
              <span style={{ width: `${progress}%` }} />
            </span>
          )}
        </div>
        <div className="card__text">
          <span className="card__title">{title}</span>
          {sub && <span className="card__sub">{sub}</span>}
          {caption && <span className="card__caption">{caption}</span>}
          {showOverview && shown.Overview && <span className="card__overview">{plainText(shown.Overview)}</span>}
        </div>
      </Link>
      {/* Buttons sit over the artwork but outside the link (no buttons inside anchors). */}
      <div className="card__overlay">
        {playable && (
          <button className="card__play" onClick={play} aria-label={`Play ${shown.Name}`} title="Play" tabIndex={-1}>
            <Icon name="play" size={18} />
          </button>
        )}
        {remind && (
          <button
            className={`card__remind ${reminder.on ? "is-on" : ""}`}
            onClick={toggleReminder}
            aria-label={reminder.on ? `Turn off the reminder for ${shown.Name}` : `Remind me about ${shown.Name}`}
            aria-pressed={reminder.on}
            title={reminder.on ? "Reminder on" : "Remind me"}
          >
            <Icon name={reminder.on ? "bellFilled" : "bell"} size={15} />
          </button>
        )}
        {canWatchlist(item) && (
          <button
            className={`card__watch ${watchlist.on ? "is-on" : ""}`}
            onClick={toggleWatchlist}
            aria-label={watchlist.on ? `Remove ${shown.Name} from watchlist` : `Add ${shown.Name} to watchlist`}
            title={watchlist.on ? "On your watchlist" : "Add to watchlist"}
            tabIndex={-1}
          >
            <Icon name={watchlist.on ? "bookmarkFilled" : "bookmark"} size={watchlist.on ? 15 : 16} />
          </button>
        )}
        {onDismiss && platform === "desktop" && (
          <button className="card__dismiss" onClick={dismiss} aria-label={`${dismissLabel}: ${shown.Name}`} title={dismissLabel}>
            <Icon name="close" size={14} />
          </button>
        )}
      </div>
      {onDismiss && platform === "mobile" && hasMenu && (
        <button className="card__more" onClick={openMore} aria-label={`More actions for ${shown.Name}`} aria-haspopup="menu">
          <Icon name="more" size={18} />
        </button>
      )}
    </div>
  );
});

export function CardSkeleton({ variant = "poster" }: { variant?: CardVariant }) {
  return (
    <div className={`card card--${variant} card--skeleton`} aria-hidden="true">
      <div className="card__media skeleton" />
      <div className="card__text">
        <span className="skeleton" style={{ height: 12, width: "70%" }} />
        <span className="skeleton" style={{ height: 10, width: "40%", marginTop: 6 }} />
      </div>
    </div>
  );
}
