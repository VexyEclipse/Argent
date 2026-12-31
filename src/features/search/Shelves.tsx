import { useTracks } from "./useTracks";
import { useEffect, useRef, useMemo, useSyncExternalStore, useState } from "react";
import { Link } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createSyncedMap } from "@/api/syncedMap";
import { useAuth } from "@/auth/AuthProvider";
import { useLibraryIndex } from "@/api/libraryIndex";
import { Row } from "@/components/Row";
import { MediaCard } from "@/components/MediaCard";
import { useVault } from "@/features/vault/store";
import { readRatings, subscribeRatings } from "@/features/ratings/store";
import { fetchSimilar } from "@/features/recommendations/similar";
import { type SmartQuery } from "./smart";

interface Shelf {
  label: string;
  term: string;
  filter: string;
  query: SmartQuery;
  hidden?: boolean;
  order: number;
}
const shelves = createSyncedMap<Shelf>({ prefsId: "argent-shelves", field: "rows", storageKey: "argent.shelves", max: 30 });
const link = (s: Shelf) =>
  "/search?q=" +
  encodeURIComponent(s.term) +
  "&type=" +
  encodeURIComponent(s.filter) +
  (s.query.animeLibraries ? "&animeLibraries=" + encodeURIComponent(s.query.animeLibraries.join(",")) : "");
export function usePersonalSearch() {
  const id = useAuth().user?.Id ?? "";
  const vault = useVault();
  const scores = useSyncExternalStore(subscribeRatings, () => readRatings(id)).ratings;
  const inventory = useMemo(
    () =>
      new Map(
        Object.values(vault.entries)
          .filter((e) => !e.missing)
          .map((e) => [e.id, e]),
      ),
    [vault],
  );
  const version = useMemo(
    () => [Object.values(scores).reduce((a, r) => a + r.ratedAt, 0), Array.from(inventory.values()).reduce((a, e) => a + e.at, 0)],
    [inventory, scores],
  );
  return { inventory, scores, version };
}
export function PinSearch({ term, query, filter }: { term: string; query: SmartQuery; filter: string }) {
  const id = useAuth().user?.Id ?? "";
  const list = shelves.use();
  const key = filter + ":" + term.toLowerCase() + (query.animeLibraries ? ":" + query.animeLibraries.join(",") : "");
  const saved = list[key];
  return (
    <button
      className={"chip" + (saved ? " is-active" : "")}
      aria-pressed={!!saved}
      onClick={() => (saved ? shelves.remove(id, key) : shelves.set(id, key, { term, label: term, filter, query, order: Date.now() }))}
    >
      {saved ? "Unpin from Home" : "+ Pin on Home"}
    </button>
  );
}
function DeferredShelf({ s }: { s: Shelf }) {
  const anchor = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (ready || !anchor.current) return;
    if (typeof IntersectionObserver === "undefined") return setReady(true);
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) setReady(true);
    }, { rootMargin: "900px 0px" });
    observer.observe(anchor.current);
    return () => observer.disconnect();
  }, [ready]);
  return ready ? <PinnedRow s={s} /> : <div ref={anchor} aria-hidden="true" style={{ height: 240 }} />;
}

function PinnedRow({ s }: { s: Shelf }) {
  const id = useAuth().user?.Id ?? "";
  const qc = useQueryClient();
  const index = useLibraryIndex();
  const extra = usePersonalSearch();
  const filtered = Boolean(s.query.audio || s.query.subtitle);
  const tracks = useTracks(filtered);
  const result = useQuery({
    queryKey: ["search", "shelf", id, s.query, extra.version, index.dataUpdatedAt, tracks.dataUpdatedAt],
    enabled: !!index.data && (!filtered || !!tracks.data),
    queryFn: async ({ signal }) => {
      const { runSmartQuery } = await import("./smartSearch");
      signal.throwIfAborted();
      return runSmartQuery(
        s.query,
        {
          ...extra,
          tracks: tracks.data,
          index: index.data,
          animeIds: index.data?.some((e) => e.anime) ? new Set(index.data.filter((e) => e.anime).map((e) => e.id)) : null,
          similar: (target, limit, keep) => fetchSimilar(qc, id, target, limit, keep),
        },
        signal,
      );
    },
    staleTime: 120000,
  });
  if (result.isError || index.isError || tracks.isError)
    return (
      <button className="chip" onClick={() => void (tracks.isError ? tracks : index.isError ? index : result).refetch()}>
        Retry {s.label}
      </button>
    );
  if (!result.data?.items.length) return null;
  return (
    <Row title={s.label} seeAllTo={link(s)}>
      {result.data.items.slice(0, 24).map((i) => (
        <MediaCard key={i.Id} item={i} />
      ))}
    </Row>
  );
}
export function PinnedShelves() {
  const rows = shelves.use();
  return (
    <>
      {Object.entries(rows)
        .filter(([, s]) => !s.hidden)
        .sort((a, b) => a[1].order - b[1].order)
        .map(([k, s], i) => (
          i < 2 ? <PinnedRow key={k} s={s} /> : <DeferredShelf key={k} s={s} />
        ))}
    </>
  );
}
function ShelfName({ row, k }: { row: Shelf; k: string }) {
  const id = useAuth().user?.Id ?? "";
  const [label, setLabel] = useState(row.label);
  return (
    <div className="studio-actions">
      <input className="input" aria-label="Home row name" value={label} onChange={(e) => setLabel(e.target.value)} />
      <button className="chip" onClick={() => shelves.set(id, k, { ...row, label: label.trim() || row.term })}>
        Rename
      </button>
      <button className="chip" onClick={() => shelves.set(id, k, { ...row, hidden: !row.hidden })}>
        {row.hidden ? "Show" : "Hide"}
      </button>
      <button className="chip" onClick={() => shelves.set(id, k, { ...row, order: -Date.now() })}>
        Move first
      </button>
      <button className="chip" onClick={() => shelves.remove(id, k)}>
        Unpin
      </button>
      <Link to={link(row)}>Open search</Link>
    </div>
  );
}
export function ManageShelves() {
  const list = shelves.use();
  return (
    <div>
      <h3>Saved searches</h3>
      {!Object.keys(list).length && <Link to="/search?q=unstarted%20anime">Search for a collection to pin</Link>}
      {Object.entries(list)
        .sort((a, b) => a[1].order - b[1].order)
        .map(([k, row]) => (
          <ShelfName key={k} k={k} row={row} />
        ))}
    </div>
  );
}
