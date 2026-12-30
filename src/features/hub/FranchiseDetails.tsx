import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { getEpisodes } from "@/api/jellyfin";
import type { IndexEntry } from "@/api/libraryIndex";
import { seasonLabel, type VaultEntry } from "@/features/vault/logic";
import { gaps } from "@/features/vault/inventory";
import { Art, Meter, useLibraryItems } from "./Presentation";
import { counted, seasonStats, walkingDead, stories, webSeries, hasStory } from "./franchises";

type RelatedProps = { name: string; items: IndexEntry[]; included: Set<string>; add: (items: IndexEntry[]) => void };
export function FranchiseGuide({ name, items, included, add }: RelatedProps) {
  const known = name === walkingDead;
  const guide = known ? stories.map((s) => ({ ...s, item: items.find((i) => hasStory(i, s.title)) })) : [];
  const missing = guide.filter((s) => !s.item);
  const local = items.filter((i) => !included.has(i.id));
  const other = items.filter((i) => !guide.some((s) => s.item?.id === i.id));
  if (!known && !local.length) return null;
  return (
    <section className="franchise-guide">
      <div className="studio-actions">
        <h2>{known ? "Series guide" : "Also in your library"}</h2>
        {known && (
          <small>
            {guide.length - missing.length} of {guide.length} shows in library
          </small>
        )}
        {!!local.length && (
          <button className="chip" onClick={() => add(local)}>
            Add {local.length} to watch order
          </button>
        )}
      </div>
      {known && (
        <div className="story-grid">
          {guide.map(({ title, year, role, item }) => {
            const body = (
              <>
                <Art id={item?.id} name={title} />
                <div>
                  <small>
                    {year} · {role}
                  </small>
                  <strong>{title}</strong>
                  <small className={item ? "story-owned" : ""}>{!item ? "Not matched" : included.has(item.id) ? "In watch order" : "In library"}</small>
                </div>
              </>
            );
            return item ? (
              <Link key={title} className="story" to={"/details/" + item.id}>
                {body}
              </Link>
            ) : (
              <div className="story" key={title}>
                {body}
              </div>
            );
          })}
        </div>
      )}
      {known && (
        <details className="web-series">
          <summary tabIndex={0}>Web series · {webSeries.length}</summary>
          <div className="short-guide">
            {webSeries.map(([title, year]) => (
              <div key={title}>
                <small>{year}</small>
                {title}
              </div>
            ))}
          </div>
          <small>Shorts may be filed under Specials on your server.</small>
        </details>
      )}
      {!!local.length && (
        <div className="studio-actions">
          {local.map((i) => (
            <button key={i.id} className="chip" onClick={() => add([i])}>
              + {i.name}
            </button>
          ))}
        </div>
      )}
      {known && !!other.length && <small>{counted(other.length, "additional title")} found in this collection.</small>}
    </section>
  );
}

export function Seasons({ id, record, season, expected }: { id: string; record?: VaultEntry; season?: number; expected?: number }) {
  const item = useLibraryItems().get(id);
  const [expanded, setExpanded] = useState(false);
  const [choice, choose] = useState<string>();
  const [limit, show] = useState(48);
  const query = useQuery({ queryKey: ["hub", "seasons", id], queryFn: () => getEpisodes(id), enabled: expanded, staleTime: 60000 });
  const summary = useMemo(() => (query.data ? seasonStats(id, query.data.Items) : undefined), [id, query.data]);
  const inventory = summary?.inventory ?? record?.inventory;
  const counts = summary?.perSeason ?? record?.perSeason ?? Object.fromEntries(Object.entries(inventory ?? {}).map(([k, nums]) => [k, nums.length]));
  const keys = Object.keys(counts)
    .filter((k) => season === undefined || season === Number(k))
    .sort((a, b) => (+a || Infinity) - (+b || Infinity));
  const selected = choice && keys.includes(choice) ? choice : keys[0];
  const total = keys.length
    ? keys.reduce((sum, key) => sum + counts[key], 0)
    : season === undefined
      ? (record?.episodes ?? item?.RecursiveItemCount)
      : undefined;
  const watched = season === undefined ? (summary?.watched ?? record?.watched) : summary ? (summary.playedBySeason[String(season)] ?? 0) : undefined;
  const regular = keys.filter((k) => k !== "0").length;
  const seasonCount = keys.length ? regular : (record?.seasons ?? item?.ChildCount);
  const title = [
    season === undefined && seasonCount ? counted(seasonCount, "season") : null,
    season === undefined && keys.includes("0") ? "Specials" : null,
    total != null ? counted(total, "episode") : null,
    watched != null ? watched + " watched" : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const numbers = inventory?.[selected] ?? [];
  const played = new Set(summary?.played[selected]);
  const issues = (key: string) => gaps({ [key]: inventory?.[key] ?? [] }, { [key]: record?.prior?.[key] ?? [] });
  const warnings = keys.filter((k) => {
    const gaps = issues(k);
    return gaps.possible.length || gaps.lost.length;
  });
  const current = selected ? issues(selected) : undefined;
  return (
    <div className="season-report">
      <button className="season-toggle" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        <span>{title || "View seasons & episodes"}</span>
        {!!warnings.length && <span className="gap-badge">{warnings.length} to check</span>}
        <span aria-hidden="true">{expanded ? "−" : "+"}</span>
      </button>
      {total != null && watched != null && <Meter value={watched} total={total} label={watched + " of " + total + " watched"} />}
      {expanded && (
        <div className="season-body">
          {query.isFetching && <small role="status">Loading episode details…</small>}
          {query.isError && (
            <button className="chip" onClick={() => void query.refetch()}>
              Couldn’t load current episodes · Retry
            </button>
          )}
          {!selected && !query.isFetching && !query.isError && <small>No episodes available.</small>}
          {keys.length > 1 && (
            <select
              className={"select season-picker" + (keys.length <= 12 ? " compact-only" : "")}
              aria-label="Choose season"
              value={selected}
              onChange={(e) => {
                choose(e.target.value);
                show(48);
              }}
            >
              {keys.map((k) => (
                <option key={k} value={k}>
                  {seasonLabel(k)} · {summary ? (summary.playedBySeason[k] ?? 0) + " / " + counts[k] + " watched" : counted(counts[k], "episode")}
                  {warnings.includes(k) ? " · Check gaps" : ""}
                </option>
              ))}
            </select>
          )}
          {keys.length > 1 && keys.length <= 12 && (
            <div className="season-choices">
              {keys.map((k) => (
                <button
                  key={k}
                  aria-pressed={k === selected}
                  onClick={() => {
                    choose(k);
                    show(48);
                  }}
                >
                  <strong>{seasonLabel(k)}</strong>
                  <small>{summary ? (summary.playedBySeason[k] ?? 0) + " / " + counts[k] + " watched" : counted(counts[k], "episode")}</small>
                  {warnings.includes(k) && <small className="gap-badge">Check gaps</small>}
                </button>
              ))}
            </div>
          )}
          {selected && (
            <>
              <strong>
                {seasonLabel(selected)} · {counted(counts[selected], "episode")}
              </strong>
              {!!current?.lost.length && <small>Previously available · {current.lost.join(", ")}</small>}
              {!!current?.possible.length && <small>Check numbering · {current.possible.join(", ")}</small>}
              {expected != null && regular === 1 && selected !== "0" && expected > counts[selected] && (
                <small>Catalogue lists {expected} episodes · verify numbering</small>
              )}
              {!!numbers.length && (
                <>
                  <div className="episode-tiles">
                    {numbers.slice(0, limit).map((n) => (
                      <span key={n} className={played.has(n) ? "is-watched" : ""} aria-label={"Episode " + n + (played.has(n) ? ", watched" : "")}>
                        {played.has(n) ? "✓ " : ""}
                        {n}
                      </span>
                    ))}
                  </div>
                  {numbers.length > limit && (
                    <button className="chip" onClick={() => show(limit + 48)}>
                      Show more episodes · {numbers.length - limit} left
                    </button>
                  )}
                  <small>{summary ? "✓ Watched · " : ""}Only numbered episodes in your library are shown.</small>
                </>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
