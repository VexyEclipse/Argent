import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { useNavigate } from "react-router";
import { detailsPath, playPathOf } from "@/components/MediaCard";
import { markFavourite, markWatched } from "@/features/details/watched";
import { useQueryClient } from "@tanstack/react-query";
import { copyIds } from "@/api/duplicates";
import { getItemFull } from "@/api/jellyfin";
import { landscapeImage, posterImage } from "@/api/images";
import { cardSubtitle, progressOf } from "@/api/format";
import { canIdentify, downloadUrl, streamUrl } from "@/api/manage";
import type { BaseItem } from "@/api/types";
import { useAuth } from "@/auth/AuthProvider";
import { Icon, type IconName } from "@/components/Icon";
import { showToast } from "@/components/Toast";
import { addToWatchlist, canWatchlist, removeFromWatchlist, useWatchlist } from "@/features/watchlist/store";
import { canRestrict } from "@/features/vault/access";
import { desktop } from "@/platform/desktop";
import { closeMenu, openDialog, startSelection, type MenuExtra, type MenuState } from "./store";

interface Action {
  id: string;
  label: string;
  icon: IconName;
  run: () => void;
  danger?: boolean;
}

const FILE_TYPES = new Set(["Movie", "Episode", "Video", "MusicVideo", "Trailer"]);
const PLAYLIST_TYPES = new Set(["Movie", "Episode", "Series", "Season", "Video", "MusicVideo", "BoxSet"]);
const TYPE_LABEL: Record<string, string> = {
  Movie: "movie",
  Episode: "episode",
  Series: "series",
  Season: "season",
  BoxSet: "collection",
  Playlist: "playlist",
  Video: "video",
};

/**
 * What you can do with one title, grouped as the menu shows it: watching it and keeping it
 * for everyone, managing it for administrators. On the title's own page (`ownPage`) the watch group is left out: those are the buttons beside
 * the menu, and the menu is for what the page doesn't already offer.
 */
function useActions(item: BaseItem, extras: MenuExtra[] = [], ownPage = false): Action[][] {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { user, isAdmin } = useAuth();
  const watchlist = useWatchlist();
  const isFile = FILE_TYPES.has(item.Type);
  const playable = item.LocationType !== "Virtual" && item.Type !== "Person" && item.Type !== "Genre";
  const progress = progressOf(item);
  const played = Boolean(item.UserData?.Played);
  const favourite = Boolean(item.UserData?.IsFavorite);
  const onList = Boolean(watchlist.items[item.Id]);
  const noun = TYPE_LABEL[item.Type] ?? "item";
  // A collection or playlist is a list of titles, not a title itself.
  const isList = item.Type === "BoxSet" || item.Type === "Playlist";

  const watch: Action[] = [];
  if (playable && !(item.Type === "Playlist" && item.ChildCount === 0)) {
    watch.push({ id: "play", label: progress > 0 && progress < 98 ? "Resume" : "Play", icon: "play", run: () => navigate(playPathOf(item)) });
    if (progress > 0 && progress < 98) watch.push({ id: "restart", label: "Play from start", icon: "skipPrev", run: () => navigate(`/play/${item.Id}?start=0`) });
  }
  if (!isList && playable)
    watch.push({
      id: "played",
      label: played ? "Mark unwatched" : "Mark watched",
      icon: played ? "eye" : "check",
      run: () => {
        const folder = item.Type === "Series" || item.Type === "Season";
        const what = item.Type === "Season" && item.SeriesName ? `${item.SeriesName}, ${item.Name}` : item.Name;
        void markWatched(qc, { ids: copyIds(item), value: !played, folders: folder ? [item.Id] : [], what }).catch(() => {});
      },
    });
  if (item.Type !== "Season")
    watch.push({
      id: "favourite",
      label: favourite ? "Remove from favourites" : "Add to favourites",
      icon: favourite ? "heartFilled" : "heart",
      run: () => void markFavourite(qc, item, !favourite).catch(() => {}),
    });
  if (canWatchlist(item) && user)
    watch.push({
      id: "watchlist",
      label: onList ? "Remove from watchlist" : "Add to watchlist",
      icon: onList ? "bookmarkFilled" : "bookmark",
      run: () => (onList ? removeFromWatchlist(user.Id, item.Id) : addToWatchlist(user.Id, item)),
    });

  if (!ownPage && item.Type !== "Season") watch.push({ id: "details", label: "Details", icon: "info", run: () => navigate(detailsPath(item)) });
  const toPlaylist: Action[] = PLAYLIST_TYPES.has(item.Type)
    ? [{ id: "playlist", label: "Add to playlist", icon: "list", run: () => openDialog("playlist", [item]) }]
    : [];
  if (!isAdmin) return [ownPage ? [] : watch, [...toPlaylist, ...extras]].filter((g) => g.length);

  const organise: Action[] = [{ id: "select", label: "Select", icon: "select", run: () => startSelection(item) }];
  if (!isList) organise.push({ id: "collection", label: "Add to collection", icon: "stack", run: () => openDialog("collection", [item]) });
  organise.push(...toPlaylist);

  const files: Action[] = [...extras];
  // The desktop app can show the title's file (or a show's folder) when the server is on the same computer.
  if (desktop?.showInFolder && !isList && item.LocationType !== "Virtual")
    files.push({
      id: "explorer",
      label: "Show in File Explorer",
      icon: "folder",
      run: async () => {
        try {
          const full = item.MediaSources?.[0]?.Path || item.Path ? item : await getItemFull(item.Id);
          const target = full.MediaSources?.[0]?.Path || full.Path;
          if (!target) return showToast("Jellyfin didn't say where this is");
          const result = await desktop!.showInFolder!(target);
          if (result === "folder") showToast("The file has gone, so its folder was opened");
          else if (result !== "shown") showToast("That's not on this computer. It only works on the computer the server runs on.");
        } catch {
          showToast("Couldn't open File Explorer");
        }
      },
    });
  if (isFile) {
    files.push({
      id: "download",
      label: "Download",
      icon: "download",
      run: () => {
        const url = downloadUrl(item.Id);
        if (desktop) desktop.download(url);
        else {
          // Jellyfin sends it as an attachment, so the page stays put.
          const a = document.createElement("a");
          a.href = url;
          a.rel = "noreferrer";
          a.click();
        }
        showToast("Download started");
      },
    });
    files.push({
      id: "stream",
      label: "Copy stream URL",
      icon: "link",
      run: async () => {
        try {
          const full = item.MediaSources?.length ? item : await getItemFull(item.Id);
          await navigator.clipboard.writeText(streamUrl(full));
          showToast("Stream URL copied. It contains your access key, so don't share it.");
        } catch {
          showToast("Couldn't copy the stream URL");
        }
      },
    });
  }

  // What the title says about itself: its details, its match, its pictures.
  const describe: Action[] = [{ id: "metadata", label: "Edit metadata", icon: "pencil", run: () => openDialog("metadata", [item]) }];
  // Fix a wrong match (e.g. it picked up another show's metadata).
  if (canIdentify(item)) describe.push({ id: "identify", label: "Identify", icon: "search", run: () => openDialog("identify", [item]) });
  describe.push({ id: "images", label: "Edit images", icon: "image", run: () => openDialog("images", [item]) });
  describe.push({ id: "refresh", label: "Refresh metadata", icon: "refresh", run: () => openDialog("refresh", [item]) });

  // What it's made of, and who it's for.
  const manage: Action[] = [];
  // Name a show's editions, or set right which folders are editions.
  if (item.Type === "Series") manage.push({ id: "editions", label: "Editions", icon: "layers", run: () => openDialog("editions", [item]) });
  if (isFile) {
    manage.push({ id: "subtitles", label: "Edit subtitles", icon: "subtitles", run: () => openDialog("subtitles", [item]) });
    manage.push({ id: "info", label: "Media info", icon: "info", run: () => openDialog("info", [item]) });
  }
  if (canRestrict(item)) manage.push({ id: "visibility", label: "Who can see this", icon: "lock", run: () => openDialog("visibility", [item]) });

  const danger: Action[] = [{ id: "delete", label: `Delete ${noun}`, icon: "trash", danger: true, run: () => openDialog("delete", [item]) }];

  return [ownPage ? [] : watch, organise, files, describe, manage, danger].filter((g) => g.length);
}

const MARGIN = 8;

export function ContextMenu({ menu }: { menu: MenuState }) {
  const { item } = menu;
  const groups = useActions(item, menu.extras, menu.ownPage);
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const thumb = item.Type === "Episode" ? landscapeImage(item, 160) : posterImage(item, 96);
  const sub = [item.Type === "BoxSet" ? "Collection" : item.Type === "Episode" || item.Type === "Season" ? item.SeriesName : item.Type, cardSubtitle(item)]
    .filter(Boolean)
    .join(" · ");

  // Keep the whole menu on screen: shift left at the right edge, open upwards near the bottom.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    const left = Math.max(MARGIN, Math.min(menu.x, window.innerWidth - width - MARGIN));
    const fitsBelow = menu.y + height + MARGIN <= window.innerHeight;
    const above = (menu.fromButton ? menu.y - 52 : menu.y) - height;
    // Below the pointer if it fits, else above it, else as close as the screen allows.
    const top = fitsBelow ? menu.y : above >= MARGIN ? above : Math.max(MARGIN, window.innerHeight - height - MARGIN);
    setPos({ left, top });
  }, [menu]);

  useEffect(() => {
    if (!pos) return;
    // From a button (keyboard, remote): focus the first action. From a right-click: focus
    // the menu itself, so arrows work without an item looking pre-selected.
    // On a TV too, where there's no pointer to choose with.
    if (menu.fromButton || document.documentElement.dataset.platform === "tv")
      ref.current?.querySelector<HTMLButtonElement>(".cmenu__item")?.focus({ preventScroll: true });
    else ref.current?.focus({ preventScroll: true });
  }, [pos, menu.fromButton]);

  // Closed without going anywhere (Escape, a click outside): focus returns to where it was,
  // instead of being dropped at the top of the page.
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    return () => {
      const now = document.activeElement;
      if (before?.isConnected && before !== document.body && (!now || now === document.body)) before.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    const outside = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && closeMenu();
    const close = () => closeMenu();
    // Its own scrolling (a long menu on a short screen) isn't the page moving away under it.
    // A scroll that revealed the trigger can dispatch after the menu has opened.
    const { scrollX, scrollY } = window;
    const scrolled = (e: Event) => {
      if (e.target instanceof Node && ref.current?.contains(e.target)) return;
      if (e.target === document && window.scrollX === scrollX && window.scrollY === scrollY) return;
      closeMenu();
    };
    document.addEventListener("pointerdown", outside, true);
    window.addEventListener("scroll", scrolled, true);
    window.addEventListener("resize", close);
    window.addEventListener("blur", close);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("scroll", scrolled, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("blur", close);
    };
  }, []);

  const onKeyDown = (e: KeyboardEvent) => {
    const items = [...(ref.current?.querySelectorAll<HTMLButtonElement>(".cmenu__item") ?? [])];
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    const focus = (n: number) => items[(n + items.length) % items.length]?.focus();
    if (e.key === "ArrowDown") focus(i + 1);
    else if (e.key === "ArrowUp") focus(i - 1);
    else if (e.key === "Home") focus(0);
    else if (e.key === "End") focus(items.length - 1);
    else if (e.key === "Escape" || e.key === "Tab" || e.key === "Backspace") closeMenu();
    // OK is still held from opening the menu: that isn't choosing its first action.
    else if (!(e.key === "Enter" && e.repeat)) return;
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <div
      ref={ref}
      className="cmenu"
      tabIndex={-1}
      role="menu"
      aria-label={`Actions for ${item.Name}`}
      style={pos ? { left: pos.left, top: pos.top } : { left: -9999, top: 0 }}
      onKeyDown={onKeyDown}
      onContextMenu={(e) => e.preventDefault()}
      data-nav-trap
      data-own-keys
    >
      <div className="cmenu__head">
        <span className={`cmenu__thumb ${item.Type === "Episode" ? "is-wide" : ""}`}>{thumb && <img src={thumb.url} alt="" />}</span>
        <span className="cmenu__titles">
          <span className="cmenu__title">{item.Name}</span>
          {sub && <span className="cmenu__sub">{sub}</span>}
        </span>
      </div>
      {groups.map((group, g) => (
        <div className="cmenu__group" role="group" key={g}>
          {group.map((a) => (
            <button
              key={a.id}
              role="menuitem"
              className={`cmenu__item ${a.danger ? "is-danger" : ""}`}
              onClick={() => {
                closeMenu();
                a.run();
              }}
            >
              <Icon name={a.icon} size={17} />
              <span>{a.label}</span>
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}
