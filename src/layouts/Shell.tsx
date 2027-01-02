import { startTransition, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link, NavLink, UNSAFE_LocationContext as LocationContext, useLocation, useNavigate, useNavigationType, useOutlet } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { client, getViews } from "@/api/jellyfin";
import { isAnimeLibrary, useLibraryGroups } from "@/api/libraries";
import { useAuth } from "@/auth/AuthProvider";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { Icon, type IconName } from "@/components/Icon";
import { JellyfinLogo, JellyfinMark } from "@/components/JellyfinLogo";
import { Lingers } from "@/components/Lingers";
import { useDialogFocus } from "@/components/useDialogFocus";
import { ModalPortal } from "@/components/ModalPortal";
import { usePending, retrySaves } from "@/api/pending";
import { useDownloads, syncOfflineProgress } from "@/features/downloads/store";
import { ToastHost } from "@/components/Toast";
import { UpdatePrompt } from "@/components/UpdatePrompt";
import { downloadsSupported } from "@/features/downloads/store";
import { ManageHost } from "@/features/manage/ManageHost";
import { PreviewHost } from "@/features/previews/Previews";
import { RatePromptHost } from "@/features/ratings/RatePrompt";
import { useNewArrivalsSync } from "@/features/upcoming/newBadges";
import { useUpcomingSync } from "@/features/upcoming/store";
import { useTogether } from "@/features/together/store";
import { useVaultNews, useVaultSync, VAULT_PATH } from "@/features/vault/store";
import { androidApp } from "@/platform/android";
import { canDissolve, fadeIn } from "@/platform/motion";
import { usePlatform } from "@/platform/platform";
import { installSpatialNavigation } from "@/platform/spatialNavigation";
import { linkOnScreen, notePlace, placeOf, scrollPageTo, useOwnScrollRestoration } from "./places";
import { useSearchShortcut } from "./useSearchShortcut";

type NavItem = {
  to: string;
  label: string;
  icon: IconName;
  end?: boolean;
};

/** Main sections. Anime appears only when the user has an anime library. */
function useNav(): NavItem[] {
  const { anime } = useLibraryGroups();
  return [
    { to: "/", label: "Home", icon: "home", end: true },
    { to: "/movies", label: "Movies", icon: "film" },
    { to: "/series", label: "Series", icon: "tv" },
    ...(anime.length ? [{ to: "/anime", label: "Anime", icon: "sparkle" as IconName }] : []),
    { to: "/collections", label: "Collections", icon: "stack" },
    { to: "/watchlist", label: "Watchlist", icon: "bookmark" },
    { to: "/hub", label: "Library hub", icon: "compass" },
  ];
}

/** Views that aren't covered by Movies/Series/Collections get their own entry. */
export function useOtherLibraries() {
  const views = useQuery({ queryKey: ["views"], queryFn: getViews, staleTime: 5 * 60_000 });
  return (views.data?.Items ?? []).filter(
    (v) => !["movies", "tvshows", "boxsets", "playlists", "livetv"].includes(v.CollectionType ?? "") && !isAnimeLibrary(v),
  );
}

function Avatar({ size = 32 }: { size?: number }) {
  const { user } = useAuth();
  if (!user) return null;
  return user.PrimaryImageTag ? (
    <img className="avatar" style={{ width: size, height: size }} src={client().userImageUrl(user.Id, user.PrimaryImageTag, size * 2)} alt="" />
  ) : (
    <span className="avatar" style={{ width: size, height: size }}>
      {user.Name.slice(0, 1).toUpperCase()}
    </span>
  );
}

function ProfileMenu() {
  const { user, isAdmin, signOut, addAccount, accounts, switchAccount, account } = useAuth();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const edge = useRef<"first" | "last">("first");
  useLayoutEffect(() => {
    if (!open) return;
    const items = ref.current?.querySelectorAll<HTMLElement>('[role="menuitem"]');
    items?.[edge.current === "last" ? items.length - 1 : 0]?.focus({ preventScroll: true });
  }, [open]);
  const others = useOtherLibraries();
  const location = useLocation();
  const platform = usePlatform();
  const vaultNews = useVaultNews();

  useEffect(() => setOpen(false), [location.pathname]);
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      setOpen(false);
      // Back to the button that opened it, not to nowhere.
      ref.current?.querySelector<HTMLElement>(".nav__avatar")?.focus();
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  const jobs = usePending(user?.Id ?? "");
  const dirty = useDownloads().filter((r) => r.dirty);
  const otherAccounts = accounts.filter((a) => a.userId !== account?.userId || a.serverId !== account?.serverId);

  return (
    <div className="menu" ref={ref}
      onBlur={(e) => {
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(e) => {
        if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
        e.preventDefault();
        if (!open) {
          edge.current = e.key === "ArrowUp" || e.key === "End" ? "last" : "first";
          setOpen(true);
          return;
        }
        const items = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]')];
        const i = items.indexOf(document.activeElement as HTMLElement);
        const next = e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : i + (e.key === "ArrowUp" ? -1 : 1);
        items[(next + items.length) % items.length]?.focus();
      }}>
      <button
        className="nav__avatar"
        onClick={() => { edge.current = "first"; setOpen((o) => !o); }}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={vaultNews ? "Account (news in your Vault)" : "Account"}
      >
        <Avatar />
        {vaultNews > 0 && <span className="nav__dot" aria-hidden="true" />}
      </button>
      <Lingers when={open}>
        {() => (
          <div className="menu__panel" role="menu">
            <div className="menu__header">
              <Avatar size={40} />
              <div>
                <div className="menu__name">{user?.Name}</div>
                <div className="menu__meta">{account?.serverName}</div>
              </div>
            </div>
            <button
              className="menu__item"
              role="menuitem"
              onClick={() => {
                retrySaves(user?.Id ?? "");
                void syncOfflineProgress();
              }}
            >
              <Icon name="refresh" size={18} />
              {jobs.length || dirty.length ? "Waiting to sync · Retry (" + (jobs.length + dirty.length) + ")" : "Synced"}
            </button>
            {(jobs.length > 0 || dirty.length > 0) && (
              <div className="menu__meta" role="status">
                {[
                  ...new Set(
                    jobs.map((j) =>
                      j
                        .replace(/^argent-/, "")
                        .replace(/^hub\//, "")
                        .replaceAll("-", " "),
                    ),
                  ),
                  ...(dirty.length ? ["Playback progress × " + dirty.length] : []),
                ].join(" · ")}
              </div>
            )}
            {dirty.some((r) => r.conflict) && (
              <Link className="menu__item" role="menuitem" to="/downloads">
                Choose resume positions
              </Link>
            )}
            <Link className="menu__item" to="/profile" role="menuitem">
              <Icon name="gear" size={18} /> Profile & settings
            </Link>
            <Link className="menu__item" to={VAULT_PATH} role="menuitem">
              <Icon name="vault" size={18} /> Vault
              {vaultNews > 0 && <span className="menu__badge">{vaultNews} missing</span>}
            </Link>
            {platform === "mobile" && (
              <Link className="menu__item" to="/watchlist" role="menuitem">
                <Icon name="bookmark" size={18} /> Watchlist
              </Link>
            )}
            <Link className="menu__item" to="/playlists" role="menuitem">
              <Icon name="list" size={18} /> Playlists
            </Link>
            {downloadsSupported() && (
              <Link className="menu__item" to="/downloads" role="menuitem">
                <Icon name="download" size={18} /> Downloads
              </Link>
            )}
            {others.length > 0 && <div className="menu__label">Libraries</div>}
            {others.map((v) => (
              <Link key={v.Id} className="menu__item" to={`/library/${v.Id}`} role="menuitem">
                <Icon name="grid" size={18} /> {v.Name}
              </Link>
            ))}
            {isAdmin && (
              <>
                <div className="menu__label">Server</div>
                <Link className="menu__item" to="/attention" role="menuitem">
                  <Icon name="wrench" size={18} /> Needs attention
                </Link>
                <a className="menu__item" href={`${client().serverUrl}/web/#/dashboard`} target="_blank" rel="noreferrer" role="menuitem">
                  <Icon name="dashboard" size={18} /> Dashboard <Icon name="external" size={14} className="menu__ext" />
                </a>
              </>
            )}
            <div className="menu__label">Users</div>
            {otherAccounts.map((a) => (
              <button key={`${a.serverId}:${a.userId}`} className="menu__item" onClick={() => switchAccount(a)} role="menuitem">
                <Icon name="user" size={18} /> {a.userName}
                <span className="menu__meta menu__meta--inline">{a.serverName}</span>
              </button>
            ))}
            <button className="menu__item" onClick={addAccount} role="menuitem">
              <Icon name="swap" size={18} /> Switch user
            </button>
            <button className="menu__item" onClick={() => signOut()} role="menuitem">
              <Icon name="logout" size={18} /> Sign out
            </button>
          </div>
        )}
      </Lingers>
    </div>
  );
}

/** Devices & Watch Together; lit while Play goes to another device or a group is active. */
function TogetherLink({ className = "nav__icon", size = 20 }: { className?: string; size?: number }) {
  const { target, group } = useTogether();
  const on = Boolean(target || group);
  const label = target ? `Playing on ${target.DeviceName}` : group ? `Watching together: ${group.GroupName}` : "Devices & Watch Together";
  return (
    <NavLink to="/together" className={`${className} ${on ? "is-on" : ""}`} aria-label={label} title={label}>
      <Icon name={group ? "users" : "cast"} size={size} />
    </NavLink>
  );
}

/** Whether the page has moved from its top: the bar over it then needs a background. */
function useScrolled() {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 24);
    on();
    window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, []);
  return scrolled;
}

function DesktopNav() {
  const nav = useNav();
  const solid = useScrolled();
  return (
    <header className={`nav ${solid ? "is-solid" : ""}`}>
      <Link to="/" className="nav__brand" aria-label="Argent home">
        <JellyfinLogo size={26} />
      </Link>
      <nav className="nav__links" aria-label="Main">
        {nav.map((n) => (
          <NavLink key={n.to} to={n.to} end={n.end} className="nav__link">
            {n.to === "/hub" && <Icon name="compass" size={16} />}
            {n.label}
          </NavLink>
        ))}
      </nav>
      <div className="nav__end">
        <NavLink to="/search" className="nav__icon" aria-label="Search" title="Search (press / anywhere)" aria-keyshortcuts="/ Control+K">
          <Icon name="search" size={20} />
        </NavLink>
        <TogetherLink />
        <ProfileMenu />
      </div>
    </header>
  );
}

function MobileLinks({ title, links, close }: { title: string; links: NavItem[]; close: () => void }) {
  const panel = useRef<HTMLDivElement>(null);
  useDialogFocus(panel);
  return (
    <ModalPortal>
      <div className="modal-backdrop mobile-links" data-nav-trap
        onPointerDown={(e) => e.target === e.currentTarget && close()}
        onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); close(); } }}>
        <div className="modal" role="dialog" aria-modal="true" aria-label={title} ref={panel} tabIndex={-1}>
          <div className="modal__header">
            <h2 className="modal__title">{title}</h2>
            <button type="button" className="btn btn--icon btn--md" aria-label="Close" onClick={close}><Icon name="close" /></button>
          </div>
          {links.map((link) => (
            <NavLink key={link.to} className="menu__item" to={link.to} onClick={close}>
              <Icon name={link.icon} size={20} /> {link.label}
            </NavLink>
          ))}
        </div>
      </div>
    </ModalPortal>
  );
}

function MobileNav() {
  const nav = useNav();
  const [sheet, setSheet] = useState<"Browse" | "More" | null>(null);
  const browse = nav.filter((item) => !["/", "/hub", "/watchlist"].includes(item.to));
  const others = useOtherLibraries();
  const { isAdmin } = useAuth();
  const more: NavItem[] = [
    { to: "/watchlist", label: "Watchlist", icon: "bookmark" },
    { to: "/playlists", label: "Playlists", icon: "list" },
    ...(downloadsSupported() ? [{ to: "/downloads", label: "Downloads", icon: "download" as const }] : []),
    { to: VAULT_PATH, label: "Vault", icon: "vault" },
    { to: "/together", label: "Devices & Watch Together", icon: "cast" },
    { to: "/profile", label: "Profile & settings", icon: "gear" },
    ...(isAdmin ? [{ to: "/attention", label: "Needs attention", icon: "wrench" as const }] : []),
  ];
  for (const v of others) browse.push({ to: "/library/" + v.Id, label: v.Name, icon: "grid" });
  const solid = useScrolled();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  // Anywhere the tab bar doesn't lead: a way back, which an app on the home screen has no
  // button for otherwise.
  useEffect(() => setSheet(null), [pathname]);
  const deeper = !["/", "/search", "/hub"].includes(pathname);
  const sheetButton = (title: "Browse" | "More", icon: IconName, links: NavItem[]) => (
    <button className={"tabbar__item" + (links.some((l) => pathname === l.to) ? " active" : "")}
      onClick={() => setSheet(title)} aria-haspopup="dialog" aria-expanded={sheet === title}>
      <Icon name={icon} size={22} /><span>{title}</span>
    </button>
  );
  const back = () => (window.history.state?.idx > 0 ? navigate(-1) : navigate("/", { replace: true }));
  return (
    <>
      <header className={`mnav ${solid ? "is-solid" : ""}`}>
        <div className="mnav__start">
          {deeper && (
            <button className="mnav__back" onClick={back} aria-label="Back">
              <Icon name="chevronLeft" size={26} />
            </button>
          )}
          <Link to="/" aria-label="Argent home">
            <JellyfinLogo size={24} />
          </Link>
        </div>
        <div className="mnav__end">
          <TogetherLink />
          <ProfileMenu />
        </div>
      </header>
      <nav className="tabbar" aria-label="Main">
        <NavLink to="/" end className="tabbar__item"><Icon name="home" size={22} /><span>Home</span></NavLink>
        {sheetButton("Browse", "grid", browse)}
        <NavLink to="/search" className="tabbar__item"><Icon name="search" size={22} /><span>Search</span></NavLink>
        <NavLink to="/hub" aria-label="Library hub" className="tabbar__item"><Icon name="compass" size={22} /><span>Hub</span></NavLink>
        {sheetButton("More", "more", more)}
      </nav>
      {sheet && <MobileLinks title={sheet} links={sheet === "Browse" ? browse : more} close={() => setSheet(null)} />}
    </>
  );
}

function TvRail() {
  const nav = useNav();
  const others = useOtherLibraries();
  const items: { to: string; label: string; icon: IconName; end?: boolean }[] = [
    { to: "/search", label: "Search", icon: "search" },
    ...nav,
    { to: "/playlists", label: "Playlists", icon: "list" },
    ...others.map((v) => ({ to: `/library/${v.Id}`, label: v.Name, icon: "grid" as IconName })),
    ...(downloadsSupported() ? [{ to: "/downloads", label: "Downloads", icon: "download" as IconName }] : []),
    { to: "/together", label: "Devices", icon: "cast" },
    { to: "/profile", label: "Profile", icon: "user" },
  ];
  return (
    <nav className="rail" aria-label="Main" data-nav-rail>
      <div className="rail__brand">
        <JellyfinMark size={34} />
      </div>
      {items.map((n) => (
        <NavLink key={n.to} to={n.to} end={n.end} className="rail__item">
          <Icon name={n.icon} size={26} />
          <span className="rail__label">{n.label}</span>
        </NavLink>
      ))}
    </nav>
  );
}

/** D-pad navigation for the whole TV app, sign-in included. */
export function useTvNavigation() {
  const platform = usePlatform();
  const location = useLocation();
  const navigate = useNavigate();
  useEffect(() => {
    if (platform !== "tv") return;
    // A page picked from the rail: the rail closes over it, and the next press starts in the page.
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && focused.closest("[data-nav-rail]")) focused.blur();
    return installSpatialNavigation(() => {
      // In the Android app, Back on the home screen (or the first page opened) leaves the app.
      const atStart = location.pathname === "/" || window.history.state?.idx === 0;
      if (atStart && androidApp) androidApp.exit();
      else if (location.pathname !== "/") navigate(-1);
    });
  }, [platform, navigate, location.pathname]);
}

/** The longest a page change waits for the new page before the dissolve goes ahead without it. */
const SWAP_LIMIT_MS = 1500;

/**
 * The page inside the shell. Going to another page dissolves the one you leave into the one
 * you reach: the old page stays on screen, at the address it had, until the browser has its
 * picture, and only then gives way. Where the browser can't dissolve (and on TV, which has
 * no frames to spare), the new page fades in instead.
 */
function Page() {
  const platform = usePlatform();
  const location = useLocation();
  const navigationType = useNavigationType();
  const outlet = useOutlet();
  const [shownPath, setShownPath] = useState(location.pathname);
  // Between the address changing and the new page taking over, the old page is held.
  const held = shownPath !== location.pathname;
  const last = useRef({ location, navigationType, outlet });

  // Where the page on screen is, kept as it's scrolled, for coming back to it.
  const returning = useRef(false);
  useOwnScrollRestoration();
  useLayoutEffect(() => {
    if (held) return;
    const from = last.current.location;
    last.current = { location, navigationType, outlet };
    // The same page at a new address (a filter picked): its place goes along.
    if (from.key !== location.key && from.pathname === location.pathname && navigationType === "REPLACE")
      notePlace(location.key, location.pathname, { ...placeOf(from.key, from.pathname), y: window.scrollY });
  });
  useEffect(() => {
    const note = () => {
      const { key, pathname } = last.current.location;
      if (!returning.current) notePlace(key, pathname, { y: window.scrollY });
    };
    // Before a click or key opens something: which link it was.
    const noteLink = (e: Event) => {
      const link = (e.target as Element | null)?.closest?.("#main a[href]");
      const { key, pathname } = last.current.location;
      if (link) notePlace(key, pathname, { link: link.getAttribute("href")! });
    };
    window.addEventListener("scroll", note, { passive: true });
    document.addEventListener("click", noteLink, true);
    return () => {
      window.removeEventListener("scroll", note);
      document.removeEventListener("click", noteLink, true);
    };
  }, []);

  const main = useRef<HTMLElement>(null);
  const waiting = useRef<(() => void)[]>([]);
  const dissolving = useRef(false);

  useLayoutEffect(() => {
    if (!held) return;
    const path = location.pathname;
    // Resolves once the new page is in the document (or has taken too long), which is when
    // the browser takes its second picture.
    const swap = () =>
      new Promise<void>((done) => {
        waiting.current.push(done);
        window.setTimeout(done, SWAP_LIMIT_MS);
        startTransition(() => setShownPath(path));
      });
    if (platform !== "tv" && canDissolve()) {
      dissolving.current = true;
      document.startViewTransition(swap);
    } else void swap();
  }, [held, location.pathname, platform]);

  // Leaving the shell altogether (for the player) mid-change: nothing is left waiting.
  useEffect(
    () => () => {
      for (const done of waiting.current.splice(0)) done();
    },
    [],
  );

  const arrived = useRef(false);
  useLayoutEffect(() => {
    if (held) return;
    // Back (or Forward) goes to where you were on that page, a new page to its top.
    const place = navigationType === "POP" ? placeOf(location.key, location.pathname) : undefined;
    const first = !arrived.current;
    arrived.current = true;
    returning.current = true;
    const stop = scrollPageTo(place?.y ?? 0, () => {
      returning.current = false;
      // Focus goes back to the link you opened, else to the page, so the keyboard and
      // remote carry on from there. Not where something on the page has taken it already.
      if (platform === "mobile" || first || (document.activeElement && document.activeElement !== document.body)) return;
      const link = place?.link ? linkOnScreen(main.current, place.link) : null;
      if (link) link.focus({ preventScroll: true });
      else if (platform !== "tv") main.current?.focus({ preventScroll: true });
    });
    for (const done of waiting.current.splice(0)) done();
    // Not the first page: the app is already coming in from its loader.
    if (first) return stop;
    if (dissolving.current) {
      dissolving.current = false;
      return stop;
    }
    const fade = fadeIn(main.current);
    return () => {
      stop();
      fade?.cancel();
    };
    // Runs when the page on screen changes, not on every address change.
  }, [shownPath]);

  const page = held ? last.current : { location, navigationType, outlet };
  const where = useMemo(() => ({ location: page.location, navigationType: page.navigationType }), [page.location, page.navigationType]);
  return (
    <main className="shell__main" id="main" ref={main} tabIndex={-1}>
      {/* A broken screen keeps the navigation, so the rest of the app stays usable. */}
      <ErrorBoundary resetKey={shownPath}>
        <LocationContext.Provider value={where}>{page.outlet}</LocationContext.Provider>
      </ErrorBoundary>
    </main>
  );
}

export function Shell() {
  const platform = usePlatform();
  const navigate = useNavigate();
  const openPath = useCallback((path: string) => navigate(path), [navigate]);
  useSearchShortcut();
  useUpcomingSync(openPath);
  useNewArrivalsSync();
  useVaultSync();

  return (
    <div className={`shell shell--${platform}`}>
      {platform === "desktop" && (
        <a
          className="skip-link"
          href="#main"
          onClick={(e) => {
            e.preventDefault(); // the address stays the page's
            document.getElementById("main")?.focus();
          }}
        >
          Skip to content
        </a>
      )}
      {platform === "desktop" && <DesktopNav />}
      {platform === "mobile" && <MobileNav />}
      {platform === "tv" && <TvRail />}
      <Page />
      <RatePromptHost />
      <UpdatePrompt />
      <ManageHost />
      <PreviewHost />
      <ToastHost />
    </div>
  );
}
