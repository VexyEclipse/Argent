import { EmptyState } from "@/components/States";
import { useEffect, useRef, useMemo, useState, useSyncExternalStore, type ReactNode, type ComponentType } from "react";
import { Link } from "react-router";
import { useQuery, useInfiniteQuery } from "@tanstack/react-query";
import { useAuth } from "@/auth/AuthProvider";
import type { IndexEntry } from "@/api/libraryIndex";
import { libraryQuery } from "@/features/recommendations/data";
import { readRatings, subscribeRatings } from "@/features/ratings/store";
import { ExternalSheet } from "@/features/trending/ExternalCard";
import { popularPage, getTrending, keyPrint, useTmdbKey } from "@/features/trending/store";
import type { TrendEntry, TrendKind } from "@/features/trending/logic";
import { cataloguePage, matches, taste } from "./catalogue";
import { additions, links, muted, plans, reactions, reactKinds } from "./state";
import { Art } from "./Presentation";
import type { MatchProps } from "./Hub";

// Keep only nearby groups of suggestions mounted on long feeds. Reserve each
// measured block's height and keep a focused card mounted for keyboard navigation.
function FeedBlock({ children }: { children: () => ReactNode }) {
  const block = useRef<HTMLDivElement>(null);
  const [height, reserve] = useState(0);
  useEffect(() => {
    const node = block.current;
    if (!node || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) reserve(0);
      else if (!node.contains(document.activeElement) && !node.querySelector("details[open]"))
        reserve(entry.boundingClientRect.height);
    }, { rootMargin: "1400px 0px" });
    observer.observe(node);
    const resize = () => reserve(0);
    window.addEventListener("resize", resize);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", resize);
    };
  }, []);
  return <div ref={block} className="poster-grid discovery" style={height ? { height } : undefined}>
    {!height && children()}
  </div>;
}

type Batch = { entries: TrendEntry[]; more: boolean };
function useFeed(kind: TrendKind, key: string, theme: string, enabled: boolean) {
  const credential = kind === "anime" ? "" : keyPrint(key);
  return useInfiniteQuery({
    queryKey: ["hub", "for-you", kind, credential, theme],
    initialPageParam: theme ? 1 : 0,
    queryFn: async ({ pageParam, signal }): Promise<Batch> => {
      if (!pageParam) return { entries: await getTrending(kind, key), more: true };
      if (kind === "anime") return cataloguePage({ page: pageParam, tag: theme === "All" ? undefined : theme || undefined }, signal);
      return popularPage(kind, key, pageParam, signal);
    },
    getNextPageParam: (last, pages, n) => {
      if (!last.more) return undefined;
      // Guard against a catalogue returning the same page indefinitely.
      if (
        n > 1 &&
        last.entries.map((e) => e.key).join() ===
          pages
            .at(-2)
            ?.entries.map((e) => e.key)
            .join()
      )
        return undefined;
      return n + 1;
    },
    enabled,
    staleTime: 3600000,
    retry: false,
    refetchOnWindowFocus: false,
  });
}

function MoreOptions({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <details className="more-actions" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary tabIndex={0}>More options</summary>
      {open && children}
    </details>
  );
}

export function Discover({ index, Match }: { index: IndexEntry[]; Match: ComponentType<MatchProps> }) {
  const id = useAuth().user!.Id;
  const { key } = useTmdbKey();
  const owned = links.use(),
    votes = reactions.use(),
    saved = additions.use(),
    followed = plans.use();
  const scores = useSyncExternalStore(subscribeRatings, () => readRatings(id)).ratings;
  const library = useQuery(libraryQuery(id));
  const [view, setView] = useState("For you");
  const [tag, setTag] = useState("");

  const [open, show] = useState<TrendEntry>();
  const [filter, setFilter] = useState("");
  const [originals, setOriginals] = useState(false);
  const adding = view === "Saved suggestions";
  const include = (kind: string) => !adding && (!filter || filter === kind) && (kind === "anime" || (!!key && !tag));
  const anime = useFeed("anime", "", tag, include("anime"));
  const movies = useFeed("movies", key, "", include("movies"));
  const series = useFeed("series", key, "", include("series"));
  const feeds = [anime, movies, series].filter((q) => q.isEnabled);
  const pending = feeds.some((q) => q.isFetching);
  const failed = feeds.filter((q) => q.isError);
  const more = feeds.some((q) => q.hasNextPage && !q.isError);
  const load = () => {
    for (const q of feeds) if (q.hasNextPage && !q.isFetching && !q.isError) void q.fetchNextPage({ cancelRefetch: false });
  };
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const target = end.current;
    if (!target || !more || pending || adding || open || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) load();
      },
      { rootMargin: "600px 0px" },
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [more, pending, adding, open, anime.data, movies.data, series.data, filter, tag, key]);
  const lookup = useMemo(() => matches(index, owned), [index, owned]);
  const rank = useMemo(() => taste(library.data ?? [], scores, votes), [library.data, scores, votes]);
  const queue = useMemo(() => Object.values(saved).sort((a, b) => b.at - a.at), [saved]);
  const describe = useMemo(() => {
    const build = (e: TrendEntry) => ({ e, ...lookup(e), ...rank(e) });
    const cached = new WeakMap<TrendEntry, ReturnType<typeof build>>();
    return (e: TrendEntry) => {
      const row = cached.get(e) ?? build(e);
      cached.set(e, row);
      return row;
    };
  }, [lookup, rank]);
  const list = useMemo(() => {
    if (adding) return queue.filter(({ entry }) => !filter || entry.kind === filter).map(({ entry }) => describe(entry));
    const sources = feeds.map((q) => q.data?.pages ?? []);
    const rows: ReturnType<typeof describe>[] = [];
    const ids = new Set<string>(),
      names = new Set<string>();
    // Rank within each batch so appending more picks never moves earlier cards.
    for (let i = 0; i < Math.max(0, ...sources.map((s) => s.length)); i++) {
      const batch: typeof rows = [];
      for (const source of sources)
        for (const e of source[i]?.entries ?? []) {
          const name = e.format + "|" + e.year + "|" + e.title.toLowerCase();
          if (ids.has(e.key) || names.has(name) || muted(votes[e.key]) || (originals && e.related.anilist.length)) continue;
          ids.add(e.key);
          names.add(name);
          const info = describe(e);
          if (!info.id && !info.uncertain) batch.push(info);
        }
      rows.push(...batch.sort((a, b) => b.score - a.score));
    }
    return rows;
  }, [adding, queue, filter, tag, key, anime.data, movies.data, series.data, votes, originals, describe]);
  const toggle = (e: TrendEntry) => (saved[e.key] ? additions.remove(id, e.key) : additions.set(id, e.key, { entry: e, date: e.date, at: Date.now() }));
  function change(v: string) {
    setView(v);
    setFilter("");
  }
  return (
    <>
      <div className="studio-actions shelf-tools">
        {["For you", "Saved suggestions"].map((v) => (
          <button key={v} className="chip" aria-pressed={view === v} onClick={() => change(v)}>
            {v}
            {v === "Saved suggestions" ? " · " + queue.length : ""}
          </button>
        ))}
        {(!tag || adding) && (key || adding) && (
          <select className="select select--compact" value={filter} aria-label="Media type" onChange={(ev) => setFilter(ev.target.value)}>
            <option value="">All media</option>
            <option value="anime">Anime</option>
            <option value="movies">Movies</option>
            <option value="series">Series</option>
          </select>
        )}
        {!adding && (
          <>
            <select
              aria-label="Anime theme"
              className="select select--compact"
              value={tag}
              onChange={(ev) => {
                const v = ev.target.value;
                setTag(v);
                change("For you");
              }}
            >
              <option value="">All themes</option>
              <option value="All">Popular anime</option>
              {["Isekai", "Reincarnation", "Time Travel", "Magic", "Video Games"].map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
            <button className="chip" aria-pressed={originals} onClick={() => setOriginals(!originals)}>
              {originals ? "Include sequels" : "Hide sequels"}
            </button>
          </>
        )}
      </div>
      {!list.length && (adding || (!pending && !more && !failed.length)) && (
        <EmptyState
          title={filter ? "No titles in this category" : adding ? "No saved suggestions" : "No new titles in this selection"}
          body={adding ? "Save suggestions from For you to keep track of titles you may want to request." : "Try another theme or include sequels."}
          action={adding && <button className="btn btn--secondary btn--md" onClick={() => change("For you")}>Explore suggestions</button>}
        />
      )}
      {Array.from({ length: Math.ceil(list.length / 60) }, (_, n) => (
        <FeedBlock key={n}>{() => list.slice(n * 60, n * 60 + 60).map(({ e, id: local, why, related, uncertain }) => {
          const inList = !!saved[e.key];
          return (
            <article className="suggestion" key={e.key}>
              <button className="poster-link" title={e.title} onClick={() => show(e)}>
                <Art url={e.poster ?? e.backdrop} name={e.title} />
                {e.score != null && <span className="poster-score">★ {e.score.toFixed(1)}</span>}
                <strong>{e.title}</strong>
              </button>
              <small className="suggestion-meta">
                {[e.year, e.kind === "anime" ? "Anime" : e.format === "movie" ? "Movie" : "Series", e.genres[0]].filter(Boolean).join(" · ")}
              </small>
              <small className="why">
                {local ? (
                  <Link className="link-button" to={"/details/" + local}>
                    Open in library
                  </Link>
                ) : (
                  why
                )}
              </small>
              <button className="chip add-choice" aria-pressed={inList} onClick={() => toggle(e)}>
                {inList ? (adding ? "Remove suggestion" : "✓ Saved") : "Save suggestion"}
              </button>
              <MoreOptions>
                <button className="chip" disabled={!!followed[e.key]} onClick={() => plans.set(id, e.key, { entry: e, date: e.date, state: "Saved" })}>
                  {followed[e.key]?.state ?? "+ Calendar"}
                </button>
                <select
                  className="select select--compact"
                  aria-label={"Feedback on " + e.title}
                  value={votes[e.key]?.kind ?? ""}
                  onChange={(event) => {
                    const kind = reactKinds.find((k) => event.target.value === k);
                    if (kind) reactions.set(id, e.key, { kind, title: e.title, at: Date.now(), genres: e.genres, poster: e.poster });
                    else reactions.remove(id, e.key);
                  }}
                >
                  <option value="">Feedback</option>
                  {reactKinds.map((k) => (
                    <option key={k}>{k}</option>
                  ))}
                </select>
                {related && (
                  <Link className="link-button" to={"/details/" + related}>
                    Related library title
                  </Link>
                )}
                <Match entry={e} index={index} related={!!uncertain} linked={local || related ? index.find((i) => i.id === (local ?? related)) : undefined} />
              </MoreOptions>
            </article>
          );
        })}</FeedBlock>
      ))}
      {!adding && (
        <div className="feed-end" ref={end}>
          {!!failed.length && (
            <button className="chip" onClick={() => failed.forEach((q) => (q.isFetchNextPageError ? void q.fetchNextPage() : void q.refetch()))}>
              Some suggestions are unavailable · Retry
            </button>
          )}
          {pending ? (
            <span role="status">{list.length ? "Loading more suggestions…" : "Finding titles for you…"}</span>
          ) : more ? (
            <button className="chip" onClick={load}>
              Load more
            </button>
          ) : !failed.length && !!list.length ? (
            <span role="status">You’ve reached the end</span>
          ) : null}
        </div>
      )}
      {open && <ExternalSheet entry={open} onClose={() => show(undefined)} />}
    </>
  );
}
