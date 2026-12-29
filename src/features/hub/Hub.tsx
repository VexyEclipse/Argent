import { useState, useMemo, useSyncExternalStore } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/auth/AuthProvider";
import { useLibraryIndex, type IndexEntry } from "@/api/libraryIndex";
import { normaliseTitle, baseTitle } from "@/api/titles";
import { getEpisodes, getItemFull } from "@/api/jellyfin";
import { libraryQuery } from "@/features/recommendations/data";
import { readRatings, subscribeRatings } from "@/features/ratings/store";
import { posterImage } from "@/api/images";
import { Artwork } from "@/components/Artwork";
import { useVault } from "@/features/vault/store";
import { gaps, inventoryLabel } from "@/features/vault/inventory";
import { useComingUp } from "@/features/upcoming/useComingUp";
import { readReminders } from "@/features/upcoming/reminders";
import { RequestTitle } from "@/features/requests/RequestTitle";
import { ExternalSheet } from "@/features/trending/ExternalCard";
import { matchEvidence, type TrendEntry } from "@/features/trending/logic";
import { options, families, plans, links, reactions, muted, reactKinds, useQueue, type Family, type Part } from "./state";
import { matches, asPart, catalogue, taste, type Candidate } from "./catalogue";
import { History, Feedback, Health } from "./Reports";

const tabs = [
  ["", "Franchises"],
  ["discover", "Discover"],
  ["calendar", "Calendar"],
  ["queue", "Play Next"],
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
  const id = useId();
  const prefs = options.use();
  const index = useLibraryIndex();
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
      <nav className="studio-actions hub-tabs" aria-label="Library tools" data-nav-row>
        {tabs.map(([path, label]) => (
          <Link className={"chip" + (tab === path ? " is-active" : "")} key={path} to={path ? "/hub/" + path : "/hub"}>
            {label}
          </Link>
        ))}
      </nav>
      {index.isError ? (
        <button className="chip" onClick={() => void index.refetch()}>
          Library unavailable · Retry
        </button>
      ) : !index.data ? (
        <p role="status">Reading your library…</p>
      ) : tab === "discover" ? (
        <Discover index={index.data} />
      ) : tab === "queue" ? (
        <Queue />
      ) : tab === "calendar" ? (
        <Calendar index={index.data} />
      ) : tab === "health" ? (
        <Health />
      ) : tab === "feedback" ? (
        <Feedback index={index.data} />
      ) : tab === "history" ? (
        <History />
      ) : (
        <Franchises index={index.data} />
      )}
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
  const id = useId();
  const vault = useVault();
  const selectedItem = index.find((i) => i.id === selected);
  const family = lists[selected];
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
  const active = family ?? (selectedItem ? { name: selectedItem.name, parts: [localPart(selectedItem)] } : undefined);
  const save = (value: Family) => families.set(id, selected, value);
  function open(key: string) {
    set({ id: key });
    setRemote(undefined);
    setLook("");
    search(index.find((i) => i.id === key)?.name ?? lists[key]?.name ?? "");
    sort("custom");
  }
  if (!active)
    return (
      <>
        <p>Start with a series or film. Add its seasons, specials and related titles, then set the order you want to watch them in.</p>
        <LocalSearch index={index} label="Find a starting title" onChoose={(i) => open(i.id)} />
        <div className="studio-actions">
          <h2>Saved franchises</h2>
          <button className="chip" aria-pressed={onlyMissing} onClick={() => filter(!onlyMissing)}>
            {onlyMissing ? "Show all" : "Missing films"}
          </button>
        </div>
        {Object.entries(lists)
          .filter(([, f]) => !onlyMissing || f.parts.some((p) => p.entry?.format === "movie" && !lookup(p.entry).id))
          .map(([k, f]) => (
            <button className="hub-line" key={k} onClick={() => open(k)}>
              <strong>{f.name}</strong>
              <span>{f.parts.length} entries</span>
            </button>
          ))}
        {!Object.keys(lists).length && <p>Choose a title above or open a suggestion below to create your first list.</p>}
        <h2>From your collection</h2>
        <div className="hub-grid">
          {index
            .filter((i) => i.type === "Series")
            .sort((a, b) => (entries.get(b.id)?.seasons ?? 0) - (entries.get(a.id)?.seasons ?? 0))
            .slice(0, 18)
            .map((i) => (
              <button className="hub-box" key={i.id} onClick={() => open(i.id)}>
                {entries.get(i.id)?.tag && (
                  <div className="hub-poster">
                    <Artwork image={posterImage({ Id: i.id, Name: i.name, Type: i.type, ImageTags: { Primary: entries.get(i.id)?.tag } }, 360)} alt="" />
                  </div>
                )}
                <strong>{i.name}</strong>
                <small>
                  {i.year} · {entries.get(i.id)?.episodes ?? "—"} episodes
                </small>
              </button>
            ))}
        </div>
      </>
    );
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
        title: active!.name + (season === 0 ? " · Specials" : " · Season " + season),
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
    return local.length ? local.every((e) => e.UserData?.Played) : !!p.id && !!entries.get(p.id)?.played;
  };
  const resume = visible.find((p) => !p.optional && !seasonPlayed(p));
  const target = resume?.season !== undefined ? seasonEpisodes(resume).find((e) => !e.UserData?.Played)?.Id : resume?.id;
  const suggested = index.filter(
    (i) => i.id !== selected && !parts.some((p) => p.id === i.id) && normaliseTitle(baseTitle(i.name)) === normaliseTitle(baseTitle(active.name)),
  );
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
      <div className="hub-box hub-lead">
        <div className="eyebrow">
          {visible.filter((p) => p.id && index.some((i) => i.id === p.id)).length} of {visible.length} matched · {visible.filter(seasonPlayed).length} watched
        </div>
        <h2>{resume ? "Next · " + resume.title : "Caught up"}</h2>
        <div className="studio-actions">
          {target && (
            <Link className="chip is-active" to={"/play/" + target}>
              Resume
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
      </div>
      {visible.map((p, n) => {
        const i = parts.findIndex((v) => v.key === p.key);
        const record = p.id ? entries.get(p.id) : undefined;
        const item = index.find((e) => e.id === p.id);
        const ambiguous = p.entry && lookup(p.entry).uncertain;
        return (
          <div className="hub-line" key={p.key}>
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
                    {seasonPlayed(p) ? "Watched" : "In library"} · {item.name}
                  </Link>
                  {p.season !== undefined && (
                    <small>
                      {seasonEpisodes(p).filter((ep) => ep.UserData?.Played).length} of {seasonEpisodes(p).length} watched
                    </small>
                  )}
                  {p.season === undefined && record?.inventory && (
                    <div>
                      <small>
                        {inventoryLabel(record)} · {record.watched ?? 0} watched
                      </small>
                      {Object.entries(record.inventory).map(([s, nums]) => (
                        <small key={s}>
                          {s === "0" ? "Specials" : "Season " + s} · {ranges(nums)}
                          {gaps({ [s]: nums }).possible.length ? " · Check numbering" : ""}
                        </small>
                      ))}
                      {!!p.expected && (record.seasons ?? 0) === 1 && p.expected > (record.episodes ?? 0) && (
                        <small>Catalogue lists {p.expected} episodes · verify numbering</small>
                      )}
                    </div>
                  )}
                </>
              ) : (
                <small>{ambiguous ? "Check match" : p.date && Date.parse(p.date) > Date.now() ? "Upcoming" : "Not matched in library"}</small>
              )}
              {p.entry && <Match entry={p.entry} index={index} linked={item} />}
              {!item && !ambiguous && p.entry && <RequestTitle entry={p.entry} />}
            </div>
            <div className="studio-actions">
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
          </div>
        );
      })}
      <div className="studio-actions">
        {family && (
          <button
            className="chip"
            onClick={() => {
              families.remove(id, selected);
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
      <div className="studio-actions">
        {suggested.slice(0, 8).map((i) => (
          <button key={i.id} className="chip" onClick={() => add([localPart(i)])}>
            + {i.name}
          </button>
        ))}
      </div>
      <p>Search AniList for films, OVAs, sequels and spin-offs. Only the search text or selected catalogue ID is sent.</p>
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
    </>
  );
}
function ranges(nums: number[]) {
  const out: string[] = [];
  for (let i = 0; i < nums.length; i++) {
    const n = nums[i];
    while (nums[i + 1] === nums[i] + 1) i++;
    out.push("E" + n + (n === nums[i] ? "" : "–" + nums[i]));
  }
  return out.join(", ") || "Numbering unavailable";
}
function Match({ entry, index, linked, related }: { entry: TrendEntry; index: IndexEntry[]; linked?: IndexEntry; related?: boolean }) {
  const id = useId();
  const [open, toggle] = useState(false);
  const selection = links.use()[entry.key];
  const detail = useQuery({ queryKey: ["item", linked?.id], queryFn: () => getItemFull(linked!.id), enabled: open && !!linked });
  return (
    <details onToggle={(e) => toggle(e.currentTarget.open)}>
      <summary>Review match</summary>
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

function Discover({ index }: { index: IndexEntry[] }) {
  const id = useId();
  const ownedLinks = links.use();
  const votes = reactions.use();
  const followed = plans.use();
  const [tag, set] = useState("Isekai");
  const [page, go] = useState(1);
  const [enabled, start] = useState(false);
  const [open, show] = useState<TrendEntry>();
  const [review, toggle] = useState(false);
  const [newOnly, fresh] = useState(true);
  const scores = useSyncExternalStore(subscribeRatings, () => readRatings(id)).ratings;
  const lookup = useMemo(() => matches(index, ownedLinks), [index, ownedLinks]);
  const library = useQuery({ ...libraryQuery(id), enabled });
  const api = useQuery({
    queryKey: ["hub", "suggestions", tag, page],
    queryFn: ({ signal }) => catalogue({ page, tag: tag || undefined }, signal),
    enabled,
    retry: false,
    staleTime: 3600000,
  });
  const result = useMemo(() => {
    const rank = taste(library.data ?? [], scores, votes);
    return (api.data ?? [])
      .map((e) => ({ e, ...lookup(e), ...rank(e) }))
      .filter((v) => !v.id && !muted(votes[v.e.key]))
      .sort((a, b) => b.score - a.score);
  }, [library.data, api.data, lookup, scores, votes]);
  const list = result.filter((v) => !!v.uncertain === review && (review || !newOnly || !v.e.related.anilist.length));
  return (
    <>
      <div className="studio-actions">
        <Link className="chip" to="/">
          Play now
        </Link>
        <button className="chip is-active" onClick={() => start(true)}>
          Find something new
        </button>
      </div>
      <p>Explore anime from AniList. Argent compares your ratings and history on this device. It excludes library matches, even if unwatched.</p>
      <div className="studio-actions">
        {["Isekai", "Reincarnation", "Time Travel", "Magic", "Video Games", ""].map((v) => (
          <button
            key={v}
            className={"chip" + (tag === v ? " is-active" : "")}
            onClick={() => {
              set(v);
              go(1);
              start(true);
            }}
          >
            {v || "All anime"}
          </button>
        ))}
      </div>
      {enabled && (
        <>
          <div className="studio-actions">
            <button className="chip" onClick={() => fresh(!newOnly)}>
              {newOnly ? "Include sequels" : "Hide sequels"}
            </button>
            <button className="chip" onClick={() => toggle(!review)}>
              {review ? "Back to recommendations" : "Check possible matches (" + result.filter((v) => v.uncertain).length + ")"}
            </button>
          </div>
          {api.isError || library.isError ? (
            <button className="chip" onClick={() => void (api.isError ? api : library).refetch()}>
              Couldn't load suggestions · Retry
            </button>
          ) : api.isPending || library.isPending ? (
            <p role="status">Comparing catalogue titles with your collection…</p>
          ) : !list.length ? (
            <p>No matches on this page. Try another page or theme.</p>
          ) : (
            <div className="hub-grid">
              {list.map(({ e, why, related }) => (
                <article className="hub-box" key={e.key}>
                  <button className="hub-cover" onClick={() => show(e)}>
                    {e.poster && <img loading="lazy" referrerPolicy="no-referrer" src={e.poster} alt="" />}
                    <strong>{e.title}</strong>
                  </button>
                  <small>
                    {e.year} · {e.medium} · {e.score ?? "—"}/10 community
                  </small>
                  <p>{why}</p>
                  {e.related.titles[0] && <small>Earlier · {e.related.titles[0]}</small>}
                  {related && (
                    <Link className="link-button" to={"/details/" + related}>
                      Related library title
                    </Link>
                  )}
                  <Match entry={e} index={index} related linked={index.find((i) => i.id === related)} />
                  <div className="studio-actions">
                    <button className="chip" onClick={() => show(e)}>
                      Details
                    </button>
                    <button className="chip" disabled={!!followed[e.key]} onClick={() => plans.set(id, e.key, { entry: e, date: e.date, state: "Saved" })}>
                      {followed[e.key]?.state ?? "+ Calendar"}
                    </button>
                    <select
                      className="select select--compact"
                      aria-label={"Feedback on " + e.title}
                      value={votes[e.key]?.kind ?? ""}
                      onChange={(event) => {
                        const kind = reactKinds.find((k) => event.target.value === k);
                        if (kind) reactions.set(id, e.key, { kind, title: e.title, at: Date.now(), genres: e.genres });
                      }}
                    >
                      <option value="">Feedback</option>
                      {reactKinds.map((k) => (
                        <option key={k}>{k}</option>
                      ))}
                    </select>
                  </div>
                </article>
              ))}
            </div>
          )}
          <div className="studio-actions">
            <button disabled={page === 1} className="chip" onClick={() => go(page - 1)}>
              Previous
            </button>{" "}
            Page {page}
            <button className="chip" disabled={api.isFetching || !api.data?.length} onClick={() => go(page + 1)}>
              Next page
            </button>
          </div>
          {open && <ExternalSheet entry={open} onClose={() => show(undefined)} />}
        </>
      )}
    </>
  );
}
function Calendar({ index }: { index: IndexEntry[] }) {
  const { cards } = useComingUp();
  const id = useId();
  const saved = plans.use(),
    all = families.use(),
    lookup = matches(index, links.use());
  const reminders = readReminders(id);
  const dated = new Map(Object.entries(saved));
  for (const f of Object.values(all))
    for (const p of f.parts)
      if (p.entry && p.date && Date.parse(p.date) > Date.now() - 86400000 && !dated.has(p.key))
        dated.set(p.key, { entry: p.entry, state: f.name, date: p.date });
  return (
    <>
      <h2>Coming up</h2>
      {!cards.length && <p>No upcoming episodes found.</p>}
      {cards.map((c) => (
        <Link className="hub-line" key={c.key} to={"/details/" + (c.item.SeriesId || c.item.Id)}>
          <span>{c.when}</span>
          <strong>{c.item.SeriesName ?? c.item.Name}</strong>
          <small>
            {c.what} {reminders[c.item.SeriesId ?? c.item.Id] ? " · Reminder on" : ""}
          </small>
        </Link>
      ))}
      <h2>Films, franchise releases and requests</h2>
      {!dated.size && <Link to="/hub/discover">Discover a title to follow</Link>}
      {[...dated]
        .sort((a, b) => (a[1].date ?? "9999").localeCompare(b[1].date ?? "9999"))
        .map(([k, p]) => {
          const match = lookup(p.entry);
          return (
            <div key={k} className="hub-line">
              <div className="hub-grow">
                <small>
                  {p.date ?? p.entry.year ?? "Date pending"} · {p.state}
                </small>
                <strong>{p.entry.title}</strong>
              </div>
              {match.id ? (
                <Link className="chip" to={"/play/" + match.id}>
                  Play
                </Link>
              ) : match.uncertain ? (
                <Match entry={p.entry} index={index} />
              ) : (
                <RequestTitle entry={p.entry} />
              )}
              {saved[k] && (
                <button className="chip" onClick={() => plans.remove(id, k)}>
                  Unfollow
                </button>
              )}
            </div>
          );
        })}
      <h2>Reminders</h2>
      {Object.entries(reminders).map(([k, v]) => (
        <Link key={k} className="hub-line" to={"/details/" + k}>
          {v.name}
        </Link>
      ))}
    </>
  );
}
function Queue() {
  const q = useQueue();
  return (
    <>
      <p>A temporary queue for this profile. Use the Play Next button on a title to add it. Played items leave the queue as it advances.</p>
      {!q.ids.length ? (
        <Link className="chip" to="/search">
          Find a title
        </Link>
      ) : (
        <Link className="chip is-active" to={"/play/" + q.ids[0] + "?queue=1"}>
          Play queue
        </Link>
      )}
      {q.ids.map((k, i) => (
        <div className="hub-line" key={k}>
          <span>{i + 1}</span>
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
