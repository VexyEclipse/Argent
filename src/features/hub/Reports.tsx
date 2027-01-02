import { EmptyState } from "@/components/States";
import { Art, Meter, Spotlight, useArtItems } from "./Presentation";
import { counted } from "./franchises";
import { dayKey } from "./dates";
import { useMemo, useState, useSyncExternalStore } from "react";
import { Link } from "react-router";
import { client, getSeasons } from "@/api/jellyfin";
import { accountStorage } from "@/api/pending";
import { evaluate, type Ranking } from "@/features/recommendations/evaluation";
import { useAuth } from "@/auth/AuthProvider";
import { useVault, useVaultMeta, useCheckStatus, checkVault, resetInventory } from "@/features/vault/store";
import { normaliseTitle } from "@/api/titles";
import { conflict, statusOf, shortSeasons, seasonLabel } from "@/features/vault/logic";
import { gaps as checkGaps } from "@/features/vault/inventory";
import { readRatings, relinkRatings, subscribeRatings } from "@/features/ratings/store";
import { readFeedback, subscribeFeedback, undoDismiss } from "@/features/recommendations/feedback";
import { relinkWatchlist } from "@/features/watchlist/store";
import { relinkReminder } from "@/features/upcoming/reminders";
import { relinkSkips } from "@/features/player/learnedSkips";
import { useTracks } from "@/features/search/useTracks";
import { download } from "@/features/ratings/transfer";
import type { IndexEntry } from "@/api/libraryIndex";
import { reactions, links } from "./state";
import { saveSessions, readSessions, historyKey, type Session } from "./history";

export function History() {
  const id = useAuth().user!.Id;
  const key = historyKey(id);
  const [rows, set] = useState(() => readSessions(key));
  const [error, warn] = useState(false);
  const [year, choose] = useState("All");
  const filtered = rows.filter((s) => year === "All" || new Date(s.at).getFullYear() === Number(year));
  const [limit, more] = useState(24);
  const byId = useArtItems(filtered.filter((s, i) => i < limit || !s.genres.length || !s.studios.length).map(s => s.parent ?? s.id));
  const hours = filtered.reduce((n, r) => n + r.seconds, 0) / 3600;
  const top = (key: "genres" | "studios") => {
    const totals = new Map<string, number>();
    for (const r of filtered) {
      const match = byId.get(r.parent ?? r.id);
      for (const name of r[key].length ? r[key] : key === "genres" ? (match?.Genres ?? []) : (match?.Studios?.map((s) => s.Name) ?? []))
        totals.set(name, (totals.get(name) ?? 0) + r.seconds);
    }
    const ranked = [...totals].sort((a, b) => b[1] - a[1]).slice(0, 4);
    if (!ranked.length) return <small>No data yet</small>;
    return ranked.map(([name, seconds]) => (
      <div className="insight" key={name}>
        <small>{name}</small>
        <small>{seconds >= 3600 ? (seconds / 3600).toFixed(1) + " h" : Math.round(seconds / 60) + " min"}</small>
        <span style={{ width: (100 * seconds) / Math.max(1, ranked[0][1]) + "%" }} />
      </div>
    ));
  };
  function change(data: Session[]) {
    if (saveSessions(key, data)) {
      set(data);
      warn(false);
    } else warn(true);
  }
  const exportButton = (
    <button
      className="chip"
      onClick={() => download(JSON.stringify({ sessions: filtered, ratings: readRatings(id).ratings }, null, 2), "argent-viewing.json", "application/json")}
    >
      Export sessions & ratings
    </button>
  );
  if (!rows.length) return (
    <EmptyState
      title="Nothing watched yet"
      body="After you watch a title, your viewing time and recent sessions on this device will appear here."
      action={<>
        <Link to="/" className="btn btn--secondary btn--md">Browse Home</Link>
        {exportButton}
      </>}
    />
  );
  const last = filtered[0];
  const totals = new Map<string, number>();
  for (const session of filtered) {
    const d = dayKey(new Date(session.at));
    totals.set(d, (totals.get(d) ?? 0) + session.seconds);
  }
  const end = new Date();
  const monthly = Array<number>(12).fill(0);
  for (const [date, seconds] of totals) monthly[Number(date.slice(5, 7)) - 1] += seconds;
  const daily = year === "All";
  const days = daily
    ? Array.from({ length: 28 }, (_, i) => new Date(end.getFullYear(), end.getMonth(), end.getDate() - 27 + i))
    : Array.from({ length: 12 }, (_, i) => new Date(Number(year), i, 1));
  const values = daily ? days.map((d) => totals.get(dayKey(d)) ?? 0) : monthly;
  const peak = Math.max(1, ...values);
  return (
    <>
      <Spotlight id={last?.parent ?? last?.id} name={last?.title ?? "Viewing history"}>
        <div className="eyebrow">{year === "All" ? "All time" : year} · On this device</div>
        <h2>{hours.toFixed(1)} hours</h2>
        <p>
          {filtered.length} sessions · {totals.size} days watched
        </p>
        <small>{daily ? "Watch time · Last 28 days" : "Monthly watch time · " + year}</small>
        {values.some(Boolean) ? <div className="watch-bars">
          {days.map((d, i) => {
            const label =
              (daily ? d.toLocaleDateString() : d.toLocaleDateString(undefined, { month: "long", year: "numeric" })) +
              " · " +
              Math.round(values[i] / 60) +
              " min";
            return <span key={dayKey(d)} role="img" aria-label={label} title={label} style={{ height: Math.max(4, (100 * values[i]) / peak) + "%" }} />;
          })}
        </div> : <p>No watch time in this period.</p>}
        {daily && <small>{days[0].toLocaleDateString()} – {end.toLocaleDateString()}</small>}
      </Spotlight>
      <div className="studio-actions">
        <select
          aria-label="Viewing year"
          className="select"
          value={year}
          onChange={(e) => {
            choose(e.target.value);
            more(24);
          }}
        >
          <option>All</option>
          {[...new Set(rows.map((s) => new Date(s.at).getFullYear()))].map((y) => (
            <option key={y}>{y}</option>
          ))}
        </select>
        {exportButton}
      </div>
      <div className="hub-grid insights">
        <div className="hub-box">
          <strong>Favourite genres</strong>
          {top("genres")}
        </div>
        <div className="hub-box">
          <strong>Top studios</strong>
          {top("studios")}
        </div>
      </div>
      {error && <p role="alert">Storage full. Your change could not be saved.</p>}
      <h2>Recent sessions</h2>
      <small>The latest 2,000 sessions on this device. Choose a duration to correct it.</small>
      {!filtered.length && <EmptyState title="No sessions this year" action={<button className="chip" onClick={() => choose("All")}>Show all years</button>} />}
      {filtered.slice(0, limit).map((s, i) => (
        <section key={s.at}>
          {(!i || dayKey(new Date(s.at)) !== dayKey(new Date(filtered[i - 1].at))) && (
            <h3 className="day-label">{new Date(s.at).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" })}</h3>
          )}
          <div className="hub-line session-row">
            <Art item={byId.get(s.parent ?? s.id)} id={s.parent ?? s.id} name={s.title} wide />
            <div className="hub-grow">
              <Link to={"/details/" + s.id}>
                <strong>{s.title}</strong>
              </Link>
              <small>
                {new Date(s.at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })} · {s.engine}
              </small>
            </div>
            <details className="duration">
              <summary tabIndex={0}>{+(s.seconds / 60).toFixed(1)} min · Edit</summary>
              <label>
                Minutes{" "}
                <input
                  style={{ width: 80 }}
                  type="number"
                  step="0.1"
                  min="0"
                  max="1440"
                  defaultValue={(s.seconds / 60).toFixed(1)}
                  onBlur={(e) => {
                    if (e.target.value && e.target.checkValidity()) change(rows.map((v) => (v === s ? { ...s, seconds: Number(e.target.value) * 60 } : v)));
                  }}
                />
              </label>
              <button className="chip" onClick={() => change(rows.filter((v) => v !== s))}>
                Remove
              </button>
            </details>
          </div>
        </section>
      ))}
      {limit < filtered.length && (
        <button className="chip" onClick={() => more(limit + 24)}>
          Show older sessions
        </button>
      )}
    </>
  );
}
function Results({ id }: { id: string }) {
  const key = accountStorage("argent.rec.evaluation", id);
  const [base, set] = useState<Ranking | null>(() => {
    try {
      const v = JSON.parse(localStorage.getItem(key) ?? "null");
      return Array.isArray(v?.picks) && Array.isArray(v.popular) ? v : null;
    } catch {
      return null;
    }
  });
  const scores = useSyncExternalStore(subscribeRatings, () => readRatings(id)).ratings;
  if (!base) return null;
  const result = evaluate(base, scores);
  return (
    <>
      <h2>How did your suggestions do?</h2>
      <p>
        These lists were saved on this device on {new Date(base.at).toLocaleDateString()}. Since then you’ve rated {result.total} titles 9 or higher.
      </p>
      <div className="hub-grid">
        <div className="hub-box">
          <strong>
            {result.personal} of {base.picks.length}
          </strong>
          <Meter value={result.personal} total={base.picks.length} label="personal picks rated 9 or higher" />
          Personal picks rated 9+
        </div>
        <div className="hub-box">
          <strong>
            {result.community} of {base.popular.length}
          </strong>
          <Meter value={result.community} total={base.popular.length} label="community picks rated 9 or higher" />
          Community picks rated 9+
        </div>
      </div>
      <button
        className="chip"
        onClick={() => {
          localStorage.removeItem(key);
          set(null);
        }}
      >
        Compare again from my next Home visit
      </button>
    </>
  );
}
export function Feedback({ index }: { index: IndexEntry[] }) {
  const id = useAuth().user!.Id;
  const data = reactions.use();
  const matches = links.use();
  const hidden = useSyncExternalStore(subscribeFeedback, () => JSON.stringify(readFeedback(id).dismissed));
  const items = JSON.parse(hidden) as Record<string, number>;
  const [filter, setFilter] = useState("All");
  const kind = (k: string) => data[k]?.kind ?? "Not interested";
  const when = (k: string) => data[k]?.at ?? items[k];
  const keys = Array.from(new Set([...Object.keys(data), ...Object.keys(items)])).sort((a, b) => when(b) - when(a));
  const names = new Map(index.map((i) => [i.id, i.name]));
  const choices = ["All", ...new Set(keys.map(kind))];
  const category = choices.includes(filter) ? filter : "All";
  return (
    <>
      <div className="studio-actions">
        {choices.map((c) => (
          <button key={c} className="chip" aria-pressed={category === c} onClick={() => setFilter(c)}>
            {c} · {c === "All" ? keys.length : keys.filter((k) => kind(k) === c).length}
          </button>
        ))}
      </div>
      {!keys.length && (
        <EmptyState
          title="Fine-tune your recommendations"
          body="Rate a suggestion in Discover or dismiss a pick on Home. You can undo either choice here."
          action={<Link className="btn btn--secondary btn--md" to="/hub/discover">Explore Discover</Link>}
        />
      )}
      <div className="feedback-cards">
        {keys
          .filter((k) => category === "All" || kind(k) === category)
          .map((k) => (
            <div className="hub-line" key={k}>
              <Art id={names.has(k) ? k : undefined} url={data[k]?.poster} name={data[k]?.title ?? names.get(k) ?? k} />
              <div className="hub-grow">
                <small>{kind(k)}</small>
                <strong>{data[k]?.title ?? names.get(k) ?? k}</strong>
                <small>
                  {new Date(when(k)).toLocaleDateString()}
                  {kind(k) === "Snooze 30 days" &&
                    (when(k) + 30 * 86400000 > Date.now() ? " · Until " + new Date(when(k) + 30 * 86400000).toLocaleDateString() : " · Expired")}
                </small>
              </div>
              <button
                className="chip"
                onClick={() => {
                  if (data[k]) reactions.remove(id, k);
                  if (items[k]) undoDismiss(id, k);
                }}
              >
                Undo
              </button>
            </div>
          ))}
      </div>
      <Results id={id} />
      {!!Object.keys(matches).length && <h2>Confirmed matches</h2>}
      {Object.entries(matches).map(([k, v]) => (
        <div key={k} className="hub-line">
          <Art id={names.has(v) ? v : undefined} name={names.get(v) ?? k} />
          <div className="hub-grow">
            <strong>{names.get(v) ?? (v === "absent" ? "Not in my library" : v)}</strong>
            <small>{k}</small>
          </div>
          <button className="chip" onClick={() => links.remove(id, k)}>
            Reset match
          </button>
        </div>
      ))}
    </>
  );
}
export function GapList() {
  const vault = useVault();
  const id = useAuth().user!.Id;
  const short = Object.entries(vault.entries).filter(([, v]) => !v.hidden && statusOf(v) === "incomplete");
  if (!short.length) return null;
  return (
    <section>
      <h2>Episode gaps · {short.length}</h2>
      {short.map(([k, v]) => {
        const { lost, possible, percent } = checkGaps(v.inventory, v.prior);
        const smaller = shortSeasons(v);
        const label = [
          lost.length ? counted(lost.length, "missing episode") : null,
          possible.length ? counted(possible.length, "numbering gap") : null,
          !lost.length && smaller.length ? counted(smaller.length, "shorter season") : null,
        ]
          .filter(Boolean)
          .join(" · ");
        return (
          <div className="hub-line" key={k}>
            <Art id={v.id} name={v.name} tag={v.tag} />
            <div className="hub-grow">
              <Link to={"/details/" + v.id}>
                <strong>{v.name}</strong>
              </Link>
              {label ? (
                <details>
                  <summary tabIndex={0}>{label}</summary>
                  {smaller.map((s) => (
                    <small key={s.season}>
                      {seasonLabel(s.season)} · {s.now} of {s.had} episodes
                    </small>
                  ))}
                  {!!lost.length && <small>Previously available · {lost.join(", ")}</small>}
                  {!!possible.length && <small>Check numbering · {possible.join(", ")}</small>}
                </details>
              ) : (
                <small>Episode count decreased</small>
              )}
              {percent !== undefined && <small>{percent}% of known episodes</small>}
            </div>
            {v.peak || v.prior ? (
              <button className="chip" onClick={() => resetInventory(id, v.id)}>
                Accept current counts
              </button>
            ) : null}
          </div>
        );
      })}
    </section>
  );
}
export function Health() {
  const { user, isAdmin } = useAuth();
  const id = user!.Id;
  const vault = useVault();
  const { checkedAt } = useVaultMeta();
  const status = useCheckStatus();
  const [scan, start] = useState(false);
  const [language, setLanguage] = useState("eng");
  const tracks = useTracks(scan);
  const rows = useMemo(() => Object.values(vault.entries).filter((v) => !v.hidden), [vault]);
  const missing = new Map<string, number>();
  for (const v of rows) if (v.missing) missing.set(v.root ?? "Library", (missing.get(v.root ?? "Library") ?? 0) + 1);
  const conflicts = useMemo(() => {
    const key = (e: (typeof rows)[number]) => [e.type, normaliseTitle(e.name), e.year].join("|");
    const present = new Map<string, typeof rows>();
    for (const entry of rows) if (!entry.missing) present.set(key(entry), [...(present.get(key(entry)) ?? []), entry]);
    return rows.filter((e) => e.missing).flatMap((old) => (present.get(key(old)) ?? []).filter((t) => conflict(old, t)).map((current) => ({ old, current })));
  }, [rows]);
  const [confirmed, done] = useState<string[]>([]);
  const [linking, busy] = useState("");
  const [problem, showProblem] = useState("");
  const unavailable = rows.filter((v) => v.missing);
  const gaps = rows.filter((v) => statusOf(v) === "incomplete");
  const present = rows.length - unavailable.length;
  const hasInventory = !!checkedAt && rows.length > 0;
  const percent = hasInventory ? Math.round((present * 100) / rows.length) : 0;
  const reimports = rows.filter((v) => !v.missing && v.previousIds?.length);
  return (
    <>
      <section className="health-overview">
        <div className="health-ring" style={{ background: "conic-gradient(var(--silver-100) " + percent + "%, var(--bg-4) 0)" }}>
          <strong>{hasInventory ? percent + "%" : "—"}</strong>
        </div>
        <div>
          <div className="eyebrow">Library availability</div>
          <h2>{hasInventory ? present.toLocaleString() + " of " + rows.length.toLocaleString() + " titles available" : "Check your collection"}</h2>
          <small>{checkedAt ? "Last checked " + new Date(checkedAt).toLocaleString() : "Run a scan to check availability and episode gaps."}</small>
          <div className="studio-actions">
            <button className="chip" disabled={status.checking} onClick={() => void checkVault(id, isAdmin)}>
              {status.checking ? "Checking…" : "Check library"}
            </button>
            <Link className="chip" to="/vault">
              Vault
            </Link>
            {isAdmin && (
              <Link className="chip" to="/attention">
                Duplicates & metadata
              </Link>
            )}
          </div>
        </div>
      </section>
      <div className="health-stats">
        {[
          [unavailable.length, "Unavailable"],
          [gaps.length, "Episode gaps"],
          [conflicts.length, "Conflicting matches"],
          [reimports.length, "Reimported"],
        ].map(([value, label]) => (
          <div key={label}>
            <strong>{checkedAt ? value : "—"}</strong>
            <small>{label}</small>
          </div>
        ))}
      </div>
      {status.error && <p role="alert">{status.error}</p>}
      {!!unavailable.length && (
        <>
          <h2>Unavailable titles</h2>
          <div className="poster-grid">
            {unavailable.slice(0, 12).map((v) => (
              <div key={v.id}>
                <Art name={v.name} />
                <strong>{v.name}</strong>
                <small>{v.year}</small>
              </div>
            ))}
          </div>
          {unavailable.length > 12 && (
            <Link className="chip" to="/vault">
              See all in Vault
            </Link>
          )}
        </>
      )}
      {[...missing].map(([root, n]) => (
        <div className="hub-line" key={root}>
          {root} · {n} unavailable
        </div>
      ))}
      <GapList />
      {!!conflicts.length && (
        <>
          <h2>Conflicting matches</h2>
          <p>
            These names and years match, but their provider IDs disagree. History stays separate. Check the current title before changing its identification.
          </p>
          {conflicts.map(({ old, current }) => (
            <div key={old.id + "-" + current.id} className="hub-line">
              <Art id={current.id} name={current.name} tag={current.tag} />
              <div className="hub-grow">
                <strong>
                  {old.name} · {old.year}
                </strong>
                <small>
                  Previous · {old.root}{" "}
                  {Object.entries(old.ids ?? {})
                    .map((e) => e.join(" "))
                    .join(" · ")}
                </small>
                <small>
                  Current · {current.root}{" "}
                  {Object.entries(current.ids ?? {})
                    .map((e) => e.join(" "))
                    .join(" · ")}
                </small>
              </div>
              <Link className="chip" to={"/details/" + current.id}>
                Check title
              </Link>
            </div>
          ))}
        </>
      )}
      {!!reimports.length && (
        <>
          <h2>Reimported titles</h2>
          <p>Reconnect ratings, notes, watchlist entries, reminders and skips. Seasons with ambiguous numbering stay separate.</p>
        </>
      )}
      {problem && <p role="alert">{problem}</p>}
      {reimports.map((v) => (
        <div className="hub-line" key={v.id}>
          <Art id={v.id} name={v.name} tag={v.tag} />
          <div className="hub-grow">
            <strong>
              {v.name} · {v.year}
            </strong>
            <small>
              {Object.entries(v.ids ?? {})
                .map((e) => e.join(" "))
                .join(" · ")}
            </small>
          </div>
          <button
            className="chip"
            disabled={!!linking || confirmed.includes(v.id)}
            onClick={async () => {
              busy(v.id);
              showProblem("");
              try {
                const session = client();
                const seasons = v.type === "Series" ? (await getSeasons(v.id)).Items : [];
                if (session !== client()) return;
                for (const old of [...(v.previousIds ?? [])].reverse()) {
                  relinkRatings(id, old, v.id, seasons);
                  relinkWatchlist(id, old, v.id);
                  relinkReminder(id, old, v.id);
                  relinkSkips(id, old, v.id, seasons);
                }
                done([...confirmed, v.id]);
              } catch {
                showProblem("Could not check the new seasons. Try again when the server is available.");
              } finally {
                busy("");
              }
            }}
          >
            {confirmed.includes(v.id) ? "Checked" : linking === v.id ? "Checking…" : "Confirm and reconnect history"}
          </button>
        </div>
      ))}
      <h2>Language coverage</h2>
      <p>Check available audio and subtitles. A series matches a language when at least one episode has that track.</p>
      <div className="studio-actions">
        <select className="select" value={language} aria-label="Language" onChange={(e) => setLanguage(e.target.value)}>
          {Object.entries({ eng: "English", swe: "Swedish", jpn: "Japanese", deu: "German", spa: "Spanish" }).map(([v, n]) => (
            <option key={v} value={v}>
              {n}
            </option>
          ))}
        </select>
        <button className="chip" disabled={tracks.isFetching} onClick={() => (scan ? void tracks.refetch() : start(true))}>
          {tracks.isFetching ? "Scanning…" : "Check tracks"}
        </button>
      </div>
      {tracks.isError && <p>Track scan failed. Retry when the server is available.</p>}
      {tracks.data &&
        rows
          .filter((v) => !v.missing)
          .map((v) => {
            const list = tracks.data.get(v.id);
            const issues = ["Audio", "Subtitle"].filter((t) => !list?.some((l) => l.Type === t && l.Language?.toLowerCase() === language));
            return issues.length ? (
              <Link className="hub-line" key={v.id} to={"/details/" + v.id}>
                <Art id={v.id} name={v.name} tag={v.tag} />
                <div className="hub-grow">
                  <strong>{v.name}</strong>
                  <small>{list?.length ? issues.join(" and ") + " missing or unlabelled" : "Tracks unknown"}</small>
                </div>
              </Link>
            ) : null;
          })}
    </>
  );
}
