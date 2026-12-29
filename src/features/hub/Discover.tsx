import { useMemo, useState, useSyncExternalStore, type ComponentType } from "react";
import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/auth/AuthProvider";
import type { IndexEntry } from "@/api/libraryIndex";
import { libraryQuery } from "@/features/recommendations/data";
import { useRecommendations } from "@/features/recommendations/useRecommendations";
import { readRatings, subscribeRatings } from "@/features/ratings/store";
import { ExternalSheet } from "@/features/trending/ExternalCard";
import { getTrending, keyPrint, useTmdbKey } from "@/features/trending/store";
import type { TrendEntry, TrendKind } from "@/features/trending/logic";
import { catalogue, matches, taste } from "./catalogue";
import { additions, links, muted, plans, reactions, reactKinds } from "./state";
import { Art } from "./Presentation";
import type { MatchProps } from "./Hub";

function useFeed(kind: TrendKind, key: string) {
  return useQuery({
    queryKey: ["trending", kind, kind === "anime" ? "" : keyPrint(key)],
    queryFn: () => getTrending(kind, key),
    enabled: kind === "anime" || !!key,
    staleTime: 3600000,
    retry: false,
  });
}

function InLibrary() {
  const picks = useRecommendations();
  const titles = picks.data?.recommended ?? [];
  if (!titles.length) return null;
  return (
    <section>
      <h2>Ready to watch in your library</h2>
      <div className="poster-grid">
        {titles.slice(0, 12).map(({ item }) => (
          <Link key={item.Id} to={"/details/" + item.Id} className="poster-link">
            <Art id={item.Id} name={item.Name} />
            <strong>{item.Name}</strong>
          </Link>
        ))}
      </div>
    </section>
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
  const [page, setPage] = useState(0);
  const [open, show] = useState<TrendEntry>();
  const [filter, setFilter] = useState("");
  const [originals, setOriginals] = useState(false);
  const anime = useFeed("anime", "");
  const movies = useFeed("movies", key);
  const series = useFeed("series", key);
  const feeds = key ? [anime, movies, series] : [anime];
  const more = useQuery({
    queryKey: ["hub", "browse", tag, page],
    queryFn: ({ signal }) => catalogue({ page, tag: tag || undefined }, signal),
    enabled: page > 0,
    retry: false,
    staleTime: 3600000,
  });
  const lookup = useMemo(() => matches(index, owned), [index, owned]);
  const rank = useMemo(() => taste(library.data ?? [], scores, votes), [library.data, scores, votes]);
  const results = useMemo(() => {
    const incoming: TrendEntry[] = page ? (more.data ?? []) : [...(anime.data ?? []), ...(key ? (movies.data ?? []) : []), ...(key ? (series.data ?? []) : [])];
    const distinct = new Map<string, TrendEntry>();
    for (const e of incoming) {
      if (muted(votes[e.key]) || (originals && e.related.anilist.length)) continue;
      const k = e.format + "|" + e.year + "|" + e.title.toLowerCase();
      if (!distinct.has(k)) distinct.set(k, e);
    }
    return [...distinct.values()]
      .map((e) => ({ e, ...lookup(e), ...rank(e) }))
      .filter((v) => !v.id)
      .sort((a, b) => b.score - a.score);
  }, [page, more.data, anime.data, movies.data, series.data, key, votes, originals, lookup, rank]);
  const adding = view === "To Be Added";
  const uncertain = results.filter((v) => v.uncertain).length;
  const queue = Object.values(saved).sort((a, b) => b.at - a.at);
  const list = (
    adding ? queue.map(({ entry: e }) => ({ e, ...lookup(e), ...rank(e) })) : results.filter((v) => !!v.uncertain === (view === "Check matches"))
  ).filter(({ e }) => !filter || e.kind === filter);
  const queries = page ? [more] : feeds;
  const pending = queries.some((q) => q.isFetching);
  const failed = queries.some((q) => q.isError);
  const toggle = (e: TrendEntry) => (saved[e.key] ? additions.remove(id, e.key) : additions.set(id, e.key, { entry: e, date: e.date, at: Date.now() }));
  function change(v: string) {
    setView(v);
    setFilter("");
  }
  return (
    <>
      <div className="studio-actions shelf-tools">
        {["For you", "To Be Added", ...(uncertain || view === "Check matches" ? ["Check matches"] : [])].map((v) => (
          <button key={v} className="chip" aria-pressed={view === v} onClick={() => change(v)}>
            {v}
            {v === "To Be Added" ? " · " + queue.length : v === "Check matches" ? " · " + uncertain : ""}
          </button>
        ))}
        {(!page || adding) && (key || adding) && (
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
              value={page ? tag || "All" : "Trending"}
              onChange={(ev) => {
                const v = ev.target.value;
                setTag(v === "All" || v === "Trending" ? "" : v);
                setPage(v === "Trending" ? 0 : 1);
                change("For you");
              }}
            >
              <option value="Trending">Trending</option>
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
      {!adding && failed && (
        <button
          className="chip"
          onClick={() =>
            queries.forEach((q) => {
              if (q.isError) void q.refetch();
            })
          }
        >
          Some suggestions are unavailable · Retry
        </button>
      )}
      {!adding && !list.length && pending && <p role="status">Finding titles for you…</p>}
      {!list.length && (adding || !pending) && (
        <div className="quiet-state">
          <strong>
            {filter
              ? "No titles in this category"
              : adding
                ? "Your list is empty"
                : view === "Check matches"
                  ? "No matches need review"
                  : "No new titles in this selection"}
          </strong>
          <p>{adding ? "Save titles from For you to keep track of what to add next." : "Try a different theme or browse another page."}</p>
          {adding && (
            <button className="chip" onClick={() => change("For you")}>
              Explore suggestions
            </button>
          )}
        </div>
      )}
      <div className="poster-grid discovery" data-nav-row>
        {list.map(({ e, id: local, why, related, uncertain }) => {
          const inList = !!saved[e.key];
          return (
            <article className="suggestion" key={e.key}>
              <button className="poster-link" onClick={() => show(e)}>
                <Art url={e.poster ?? e.backdrop} name={e.title} />
                {e.score != null && <span className="poster-score">★ {e.score.toFixed(1)}</span>}
                <strong>{e.title}</strong>
              </button>
              <small>{[e.year, e.kind === "anime" ? "Anime" : e.format === "movie" ? "Film" : "Series", e.genres[0]].filter(Boolean).join(" · ")}</small>
              <small className="why">{local ? "Now in your library" : why}</small>
              {local && (
                <Link className="chip" to={"/details/" + local}>
                  Open title
                </Link>
              )}
              <button className="chip add-choice" aria-pressed={inList} onClick={() => toggle(e)}>
                {inList ? (adding ? "Remove from list" : "✓ Added") : "+ To Be Added"}
              </button>
              <details className="more-actions">
                <summary tabIndex={0}>More options</summary>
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
                <Match entry={e} index={index} related={!!uncertain} linked={index.find((i) => i.id === (local ?? related))} />
              </details>
            </article>
          );
        })}
      </div>
      {!adding && !filter && (
        <div className="studio-actions">
          {page > 0 && (
            <button
              className="chip"
              onClick={() => {
                setPage(page - 1);
                change("For you");
              }}
            >
              {page === 1 ? "Back to trending" : "Previous"}
            </button>
          )}
          <button
            className="chip"
            disabled={!!page && (more.isFetching || more.data?.length === 0)}
            onClick={() => {
              setPage(page + 1);
              change("For you");
            }}
          >
            {page ? "Next page" : "Explore more anime"}
          </button>
        </div>
      )}
      {!adding && !pending && !list.length && !filter && view === "For you" && <InLibrary />}
      {open && <ExternalSheet entry={open} onClose={() => show(undefined)} />}
    </>
  );
}
