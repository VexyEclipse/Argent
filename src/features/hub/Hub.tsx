import { EmptyState } from "@/components/States";
import { useActiveStrip } from "@/components/useActiveStrip";
import { useState, useMemo } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/auth/AuthProvider";
import { useLibraryIndex, type IndexEntry } from "@/api/libraryIndex";
import { normaliseTitle } from "@/api/titles";
import { getEpisodes, getItemFull } from "@/api/jellyfin";
import { Art, ArtProvider, useArtItems, Spotlight, Meter, useLibraryItems } from "./Presentation";
import { Discover } from "./Discover";
import { Calendar } from "./Calendar";
import { useVault } from "@/features/vault/store";
import { franchiseGroups, counted } from "./franchises";
import { FranchiseGuide, Seasons } from "./FranchiseDetails";
import { RequestTitle } from "@/features/requests/RequestTitle";
import { matchEvidence, type TrendEntry } from "@/features/trending/logic";
import { options, families, links, useQueue, type Family, type Part } from "./state";
import { matches, asPart, catalogue, type Candidate } from "./catalogue";
import { History, Feedback, Health } from "./Reports";

const tabs = [
  ["", "Franchises"],
  ["discover", "Discover"],
  ["calendar", "Calendar"],
  ["queue", "Queue"],
  ["health", "Library health"],
  ["history", "Viewing history"],
  ["feedback", "Feedback"],
];
const byDate = (p: Part) => p.date ?? (p.year ? p.year + "-12-31" : "9999");
const move = <T,>(a: T[], i: number, j: number) => {
  const copy = [...a];
  copy.splice(j, 0, ...copy.splice(i, 1));
  return copy;
};
const useId = () => useAuth().user!.Id;

export default function Hub() {
  const { tab = "" } = useParams();
  const tabsRef = useActiveStrip<HTMLElement>(tab);
  const id = useId();
  const prefs = options.use();
  const index = useLibraryIndex(!["history", "health", "queue"].includes(tab));
  return (
    <div className="page hub">
      <div className="hub-heading">
        <div>
          <div className="eyebrow">Your library</div>
          <h1>{tabs.find(([path]) => tab === path)?.[1] ?? "Library hub"}</h1>
        </div>
        <button
          className={"chip" + (prefs.spoilers ? " is-active" : "")}
          aria-pressed={!!prefs.spoilers}
          onClick={() => options.set(id, "spoilers", !prefs.spoilers)}
        >
          Spoiler protection · {prefs.spoilers ? "On" : "Off"}
        </button>
      </div>
      <nav ref={tabsRef} className="studio-actions hub-tabs active-strip" aria-label="Library tools" data-nav-row>
        {tabs.map(([path, label]) => (
          <Link
            aria-current={tab === path ? "page" : undefined}
            className={"chip" + (tab === path ? " is-active" : "")}
            key={path}
            to={path ? "/hub/" + path : "/hub"}
          >
            {label}
          </Link>
        ))}
      </nav>
      <ArtProvider id={id} full={!["history", "health", "queue"].includes(tab)}>
        {tab === "history" ? (
          <History />
        ) : tab === "queue" ? (
          <Queue />
        ) : tab === "health" ? (
          <Health />
        ) : index.isError && !index.data ? (
          <button className="chip" onClick={() => void index.refetch()}>
            Library unavailable · Retry
          </button>
        ) : !index.data ? (
          <p role="status">Reading your library…</p>
        ) : tab === "discover" ? (
          <Discover index={index.data} Match={Match} />
        ) : tab === "calendar" ? (
          <Calendar index={index.data} Match={Match} />
        ) : tab === "feedback" ? (
          <Feedback index={index.data} />
        ) : (
          <Franchises index={index.data} />
        )}
      </ArtProvider>
    </div>
  );
}

function localPart(i: IndexEntry): Part {
  return { key: "local:" + i.id, id: i.id, title: i.name, type: i.type, year: i.year };
}
function LocalSearch({ index, onChoose, label }: { index: IndexEntry[]; onChoose: (i: IndexEntry) => void; label: string }) {
  const [query, set] = useState("");
  const q = normaliseTitle(query);
  return (
    <div>
      <input className="hub-input" aria-label={label} placeholder={label} value={query} onChange={(e) => set(e.target.value)} />
      {q && (
        <div className="hub-suggestions">
          {index
            .filter((i) => [i.name, i.original].some((n) => n && normaliseTitle(n).includes(q)))
            .slice(0, 12)
            .map((i) => (
              <button
                key={i.id}
                onClick={() => {
                  onChoose(i);
                  set("");
                }}
              >
                {i.name} · {i.year} · {i.type}{" "}
                <small>
                  {Object.entries(i.ids)
                    .map(([k, v]) => k + " " + v)
                    .join(" · ")}
                </small>
              </button>
            ))}
        </div>
      )}
    </div>
  );
}
function Franchises({ index }: { index: IndexEntry[] }) {
  const [params, set] = useSearchParams();
  const selected = params.get("id") ?? "";
  const lists = families.use();
  const library = useLibraryItems();
  const id = useId();
  const vault = useVault();
  const selectedItem = index.find((i) => i.id === selected);
  const groups = useMemo(() => franchiseGroups(index), [index]);
  const group = groups.get(selected);
  const familyKey = lists[selected] ? selected : (group?.items.find((i) => lists[i.id])?.id ?? selected);
  const family = lists[familyKey];
  const [shown, showMore] = useState(12);
  const items = group?.items ?? (selectedItem ? [selectedItem] : []);
  const groupName = group?.name ?? selectedItem?.name;
  const [term, search] = useState(index.find((i) => i.id === selected)?.name ?? "");
  const [onlyMissing, filter] = useState(false);
  const [mode, sort] = useState("custom");
  const byRelease = mode !== "custom";
  const [hideOptional, hide] = useState(false);
  const [look, setLook] = useState("");
  const [remote, setRemote] = useState<number>();
  const ownedLinks = links.use();
  const lookup = useMemo(() => matches(index, ownedLinks), [index, ownedLinks]);
  const api = useQuery({
    queryKey: ["hub", "relations", remote, look],
    enabled: !!(remote || look),
    queryFn: ({ signal }) => catalogue(remote ? { id: remote } : { text: look }, signal),
    staleTime: 3600000,
    retry: false,
  });
  const entries = useMemo(
    () =>
      new Map(
        Object.values(vault.entries)
          .filter((e) => !e.missing)
          .map((e) => [e.id, e]),
      ),
    [vault],
  );
  const selectedSeries = useQuery({
    queryKey: ["hub", "seasons", selected],
    queryFn: () => getEpisodes(selected),
    enabled: selectedItem?.type === "Series",
    staleTime: 60000,
  });
  const episodes = (selectedSeries.data?.Items ?? []).filter((ep) => ep.LocationType !== "Virtual");
  const seasonNumbers = [...new Set(episodes.map((e) => e.ParentIndexNumber ?? 1))].sort((a, b) => a - b);
  const active = family ?? (selectedItem ? { name: groupName!, parts: items.map(localPart) } : undefined);
  const save = (value: Family) => families.set(id, familyKey, value);
  function open(key: string) {
    set(key ? { id: key } : {});
    hide(false);
    window.scrollTo(0, 0);
    setRemote(undefined);
    setLook("");
    search(index.find((i) => i.id === key)?.name ?? lists[key]?.name ?? "");
    sort("custom");
  }
  if (!active) {
    const saved = Object.entries(lists).filter(([, f]) => !onlyMissing || f.parts.some((p) => p.entry?.format === "movie" && !lookup(p.entry).id));
    const grouped = [...new Set(groups.values())].filter((g) => !g.items.some((i) => lists[i.id])).sort((a, b) => b.items.length - a.items.length);
    const picks = index
      .filter((i) => i.type === "Series" && !lists[i.id] && !groups.has(i.id))
      .sort((a, b) => (entries.get(b.id)?.seasons ?? 0) - (entries.get(a.id)?.seasons ?? 0))
      .slice(0, 18);
    const lead = saved[0];
    const hero = lead?.[0] ?? grouped[0]?.items[0].id ?? picks[0]?.id ?? index[0]?.id;
    const name = lead?.[1].name ?? grouped[0]?.name ?? picks[0]?.name ?? index[0]?.name ?? "";
    return (
      <>
        <Spotlight id={hero} name={name}>
          <div className="eyebrow">{lead ? "Your watch order" : grouped.length ? "In your library" : "Build a watch order"}</div>
          <h2>{name || "Start a franchise"}</h2>
          <p>
            {lead ? lead[1].parts.length + " entries in your watch order" : "Bring seasons, movies and specials together in the order you want to watch them."}
          </p>
          {hero && (
            <button className="chip is-active" onClick={() => open(hero)}>
              {lead || grouped.length ? "Open franchise" : "Start with this title"}
            </button>
          )}
        </Spotlight>
        <div className="studio-actions shelf-tools">
          <h2>Saved franchises</h2>
          <LocalSearch index={index} label="Find a starting title" onChoose={(i) => open(i.id)} />
          <button className="chip" aria-pressed={onlyMissing} onClick={() => filter(!onlyMissing)}>
            {onlyMissing ? "Show all" : "Missing movies"}
          </button>
        </div>
        {!saved.length && <p>{onlyMissing ? "No saved franchises with missing movies." : "Choose a title to start your first watch order."}</p>}
        <div className="family-grid">
          {saved.map(([k, f]) => {
            const count = f.parts.filter((p) => (p.entry ? lookup(p.entry).id : p.id && index.some((i) => i.id === p.id))).length;
            return (
              <button key={k} className="family-card" onClick={() => open(k)}>
                <Art id={k} name={f.name} wide />
                <span>
                  <strong>{f.name}</strong>
                  <small>
                    {count} of {f.parts.length} in library
                  </small>
                  <Meter value={count} total={f.parts.length} label={count + " matched"} />
                </span>
              </button>
            );
          })}
        </div>
        {!!grouped.length && (
          <>
            <h2>Franchises in your library</h2>
            <div className="family-grid">
              {grouped.slice(0, shown).map((g) => {
                const first = g.items[0];
                const series = g.items.filter((i) => i.type === "Series").length;
                const movies = g.items.length - series;
                return (
                  <button key={first.id} className="family-card" onClick={() => open(first.id)}>
                    <Art id={first.id} name={g.name} wide />
                    <span>
                      <strong>{g.name}</strong>
                      <small>{[series ? series + " series" : null, movies ? counted(movies, "movie") : null].filter(Boolean).join(" · ")}</small>
                    </span>
                  </button>
                );
              })}
            </div>
            {shown < grouped.length && (
              <button className="chip" onClick={() => showMore(shown + 12)}>
                Show more franchises · {grouped.length - shown} left
              </button>
            )}
          </>
        )}
        {!!picks.length && (
          <>
            <h2>From your collection</h2>
            <div className="poster-grid">
              {picks.map((i) => {
                const record = entries.get(i.id);
                return (
                  <button className="poster-link" key={i.id} onClick={() => open(i.id)}>
                    <Art id={i.id} name={i.name} tag={record?.tag} />
                    <strong>{i.name}</strong>
                    <small>{[i.year, record?.episodes ? record.episodes + " episodes" : "Series"].filter(Boolean).join(" · ")}</small>
                  </button>
                );
              })}
            </div>
          </>
        )}
      </>
    );
  }
  const parts = active.parts;
  const update = (parts: Part[]) => save({ ...active, parts });
  const add = (p: Part[]) => {
    const merged = [...parts];
    for (const entry of p) {
      const match = merged.findIndex((v) => v.key === entry.key || (entry.id && v.id === entry.id && v.season === undefined && !v.entry));
      if (match < 0) merged.push(entry);
      else if (!merged[match].entry && entry.entry) merged[match] = entry;
    }
    update(merged);
  };
  const makePart = (e: Candidate) => asPart(e, lookup(e).id);
  function splitSeasons() {
    const idx = parts.findIndex((p) => p.id === selected && p.season === undefined);
    if (idx < 0) return;
    const updated = [...parts];
    const split = seasonNumbers.map((season) => {
      const part = episodes.filter((e) => (e.ParentIndexNumber ?? 1) === season);
      const date = part
        .map((e) => e.PremiereDate?.slice(0, 10))
        .filter(Boolean)
        .sort()[0];
      return {
        id: selected,
        season,
        optional: season === 0,
        key: "season:" + selected + ":" + season,
        title: selectedItem!.name + (season === 0 ? " · Specials" : " · Season " + season),
        type: "Season",
        date,
        year: date ? Number(date.slice(0, 4)) : selectedItem?.year,
      };
    });
    updated.splice(idx, 1, ...split);
    update(updated);
  }
  const available = parts.map((p) => {
    const current = p.entry ? lookup(p.entry).id : p.id;
    const id = current && index.some((i) => i.id === current) ? current : undefined;
    return { ...p, id };
  });
  const release = [...available].sort((a, b) => byDate(a).localeCompare(byDate(b)));
  // A known prequel or parent precedes its child. A cycle falls back to release order.
  const recommended: typeof available = [];
  const visited = new Set<string>();
  function visit(p: (typeof available)[number]) {
    if (visited.has(p.key)) return;
    visited.add(p.key);
    for (const pre of p.entry?.related.anilist ?? []) {
      const match = available.find((i) => i.key === "anilist:" + pre);
      if (match) visit(match);
    }
    recommended.push(p);
  }
  release.forEach(visit);
  const ordered = mode === "recommended" ? recommended : mode === "release" ? release : available;
  const visible = ordered.filter((p) => !hideOptional || !p.optional);
  const seasonEpisodes = (p: Part) => (p.id !== selected ? [] : episodes.filter((e) => p.season === undefined || (e.ParentIndexNumber ?? 1) === p.season));
  const seasonPlayed = (p: Part) => {
    const local = seasonEpisodes(p);
    return local.length ? local.every((e) => e.UserData?.Played) : !!p.id && !!(library.get(p.id)?.UserData?.Played ?? entries.get(p.id)?.played);
  };
  const resume = visible.find((p) => !p.optional && !seasonPlayed(p));
  const started = visible.some(seasonPlayed) || !!(resume?.id && (
    library.get(resume.id)?.UserData?.PlaybackPositionTicks ||
    seasonEpisodes(resume).some((e) => e.UserData?.Played || e.UserData?.PlaybackPositionTicks)
  ));
  const target = resume?.season !== undefined ? seasonEpisodes(resume).find((e) => !e.UserData?.Played)?.Id : resume?.id;
  const included = new Set(available.map((p) => p.id).filter((v): v is string => !!v));
  return (
    <>
      <div className="studio-actions">
        <button className="chip" onClick={() => open("")}>
          All franchises
        </button>
        <h2>{active.name}</h2>
        <button className="chip" onClick={() => save(active)}>
          {family ? "Saved" : "Save franchise"}
        </button>
      </div>
      <Spotlight id={selected} name={active.name}>
        <div className="eyebrow">
          Watch order · {visible.filter((p) => p.id && index.some((i) => i.id === p.id)).length} of {visible.length} matched · {visible.filter(seasonPlayed).length} watched
        </div>
        <h2>{resume ? "Next · " + resume.title : "Caught up"}</h2>
        <div className="studio-actions">
          {target && (
            <Link className="chip is-active" to={"/play/" + target}>
              {started ? "Resume" : "Start watching"}
            </Link>
          )}
          <select className="select select--compact" value={mode} aria-label="Watch order" onChange={(e) => sort(e.target.value)}>
            <option value="custom">My watch order</option>
            <option value="recommended">Recommended order</option>
            <option value="release">Release order</option>
          </select>
          {seasonNumbers.length > 1 && parts.some((p) => p.id === selected && p.season === undefined) && (
            <button className="chip" onClick={splitSeasons}>
              Arrange individual seasons
            </button>
          )}
          <button className="chip" onClick={() => hide(!hideOptional)}>
            {hideOptional ? "Include optional" : "Hide optional"}
          </button>
        </div>
        <Meter value={visible.filter(seasonPlayed).length} total={visible.length} label="Watch progress" />
      </Spotlight>
      <FranchiseGuide name={group?.name ?? ""} items={items} included={included} add={(rows) => add(rows.map(localPart))} />
      <h2>Watch order · {visible.length}</h2>
      {!visible.length && <p>All entries are optional. Choose Include optional to see them.</p>}
      {visible.map((p, n) => {
        const i = parts.findIndex((v) => v.key === p.key);
        const record = p.id ? entries.get(p.id) : undefined;
        const item = index.find((e) => e.id === p.id);
        const ambiguous = p.entry && lookup(p.entry).uncertain;
        return (
          <section className="hub-line part-line" key={p.key}>
            <Art id={p.id} url={p.entry?.poster} name={p.title} />
            <span className="hub-num">{String(n + 1).padStart(2, "0")}</span>
            <div className="hub-grow">
              <small>
                {p.type} · {p.date ?? p.year ?? "Undated"}
                {p.optional ? " · Optional" : ""}
              </small>
              <strong>{p.title}</strong>
              {item ? (
                <>
                  <Link className="link-button" to={"/details/" + item.id}>
                    {seasonPlayed(p) ? "Watched" : "In library"} · {item.name === p.title ? "Open details" : item.name}
                  </Link>
                </>
              ) : (
                <small>{ambiguous ? "Check match" : p.date && Date.parse(p.date) > Date.now() ? "Upcoming" : "Not matched in library"}</small>
              )}
              {p.entry && <Match entry={p.entry} index={index} linked={item} />}
              {!item && !ambiguous && p.entry && <RequestTitle entry={p.entry} />}
            </div>
            <div className="studio-actions order-actions">
              {!byRelease && (
                <>
                  <button className="chip" disabled={!i} aria-label="Move earlier" onClick={() => update(move(parts, i, i - 1))}>
                    ↑
                  </button>
                  <button className="chip" disabled={i === parts.length - 1} aria-label="Move later" onClick={() => update(move(parts, i, i + 1))}>
                    ↓
                  </button>
                </>
              )}
              <button className="chip" onClick={() => update(parts.map((v) => (v.key === p.key ? { ...v, optional: !v.optional } : v)))}>
                {p.optional ? "Make required" : "Optional"}
              </button>
              {parts.length > 1 && (
                <button className="chip" onClick={() => update(parts.filter((v) => v.key !== p.key))}>
                  Remove
                </button>
              )}
            </div>
            {item?.type === "Series" && <Seasons key={item.id} id={item.id} record={record} season={p.season} expected={p.expected} />}
          </section>
        );
      })}
      <div className="studio-actions">
        {family && (
          <button
            className="chip"
            onClick={() => {
              families.remove(id, familyKey);
              open("");
            }}
          >
            Unsave list
          </button>
        )}
        <small>Recommended order uses release dates and known prerequisites. Drag-free ordering controls are available in My watch order.</small>
      </div>
      <h2>Add to this franchise</h2>
      <LocalSearch index={index} onChoose={(i) => add([localPart(i)])} label="Add a library title" />
      <details className="anime-lookup" open={!!selectedItem?.anime}>
        <summary tabIndex={0}>Find related anime</summary>
        <p>Search AniList for movies, OVAs, sequels and spin-offs. Only the search text or selected catalogue ID is sent.</p>
        <form
          className="studio-actions"
          onSubmit={(e) => {
            e.preventDefault();
            setRemote(undefined);
            setLook(term.trim());
          }}
        >
          <input className="hub-input" aria-label="AniList title" value={term} onChange={(e) => search(e.target.value)} />
          <button className="chip" type="submit">
            Search AniList
          </button>
        </form>
        {api.isFetching && <p role="status">Loading related titles…</p>}
        {api.data?.length === 0 && <p>No titles found. Try the original title.</p>}
        {api.isError && (
          <button className="chip" onClick={() => void api.refetch()}>
            Try AniList again
          </button>
        )}
        {remote && api.data?.length ? (
          <button className="chip is-active" onClick={() => add(api.data.map(makePart))}>
            Add these {api.data.length} entries
          </button>
        ) : null}
        {api.data?.map((e) => (
          <div className="hub-line" key={e.key}>
            <Art name={e.title} url={e.poster} />
            <div className="hub-grow">
              <strong>{e.title}</strong>
              <small>
                {e.relation} · {e.medium} · {e.year}
              </small>
            </div>
            <button className="chip" onClick={() => setRemote(Number(e.ids.anilist))}>
              Related titles
            </button>
            <button className="chip" onClick={() => add([makePart(e)])}>
              + Add
            </button>
          </div>
        ))}
      </details>
    </>
  );
}
export type MatchProps = { entry: TrendEntry; index: IndexEntry[]; linked?: IndexEntry; related?: boolean };
function Match({ entry, index, linked, related }: MatchProps) {
  const id = useId();
  const [open, toggle] = useState(false);
  const selection = links.use()[entry.key];
  const detail = useQuery({ queryKey: ["item", linked?.id], queryFn: () => getItemFull(linked!.id), enabled: open && !!linked });
  return (
    <details onToggle={(e) => toggle(e.currentTarget.open)}>
      <summary tabIndex={0}>Review match</summary>
      <small>
        {entry.titles.slice(0, 3).join(" · ")} · {entry.year} · {entry.key}
      </small>
      <small>{selection ? "Manually confirmed" : !linked ? "No confirmed library match" : related ? "Related title only" : matchEvidence(entry, linked)}</small>
      {linked && (
        <small>
          {linked.name} · {linked.original} · {linked.year} ·{" "}
          {Object.entries(linked.ids)
            .map((a) => a.join(" "))
            .join(" · ")}{" "}
          {detail.data?.Path}
        </small>
      )}
      {open && <LocalSearch index={index} label="Confirm a local match" onChoose={(i) => links.set(id, entry.key, i.id)} />}
      <button className="chip" onClick={() => links.set(id, entry.key, "absent")}>
        Not in my library
      </button>
      <button className="chip" onClick={() => links.remove(id, entry.key)}>
        Use automatic match
      </button>
    </details>
  );
}

function Queue() {
  const q = useQueue();
  const items = useArtItems(q.ids);
  return (
    <>
      {!q.ids.length ? (
        <EmptyState
          title="Your queue is empty"
          body="Choose Add to queue on a movie or episode to save it here."
          action={<Link className="btn btn--secondary btn--md" to="/search">Find a title</Link>}
        />
      ) : (
        <>
          <p>Played items leave this profile’s queue as it advances.</p>
          <Link className="chip is-active" to={"/play/" + q.ids[0] + "?queue=1"}>
            Play queue
          </Link>
        </>
      )}
      {q.ids.map((k, i) => (
        <div className="hub-line" key={k}>
          <span>{i + 1}</span>
          <Art id={k} item={items.get(k)} name={q.list[k].name} />
          <Link className="hub-grow" to={"/details/" + k}>
            {q.list[k].name}
          </Link>
          <button className="chip" disabled={i === 0} onClick={() => q.move(k)}>
            Move first
          </button>
          <button className="chip" onClick={() => q.remove(k)}>
            Remove
          </button>
        </div>
      ))}
    </>
  );
}
