import { useMemo, useState, useSyncExternalStore } from "react";
import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { client, getSeasons } from "@/api/jellyfin";
import { accountStorage } from "@/api/pending";
import { evaluate, type Ranking } from "@/features/recommendations/evaluation";
import { useAuth } from "@/auth/AuthProvider";
import { useVault, useVaultMeta, useCheckStatus, checkVault, resetInventory } from "@/features/vault/store";
import { normaliseTitle } from "@/api/titles";
import { conflict, statusOf } from "@/features/vault/logic";
import { inventoryLabel } from "@/features/vault/inventory";
import { readRatings, relinkRatings, subscribeRatings } from "@/features/ratings/store";
import { readFeedback, subscribeFeedback, undoDismiss } from "@/features/recommendations/feedback";
import { relinkWatchlist } from "@/features/watchlist/store";
import { relinkReminder } from "@/features/upcoming/reminders";
import { relinkSkips } from "@/features/player/learnedSkips";
import { collectTracks } from "@/features/search/tracks";
import { download } from "@/features/ratings/transfer";
import { libraryQuery } from "@/features/recommendations/data";
import type { IndexEntry } from "@/api/libraryIndex";
import { reactions, links } from "./state";
import { saveSessions, readSessions, historyKey, type Session } from "./history";

export function History() {
  const id = useAuth().user!.Id;
  const key = historyKey(id);
  const [rows, set] = useState(() => readSessions(key));
  const [error, warn] = useState(false);
  const [year, choose] = useState("All");
  const metadata = useQuery(libraryQuery(id));
  const byId = new Map(metadata.data?.map((i) => [i.Id, i]));
  const filtered = rows.filter((s) => year === "All" || new Date(s.at).getFullYear() === Number(year));
  const hours = filtered.reduce((n, r) => n + r.seconds, 0) / 3600;
  const top = (key: "genres" | "studios") => {
    const totals = new Map<string, number>();
    for (const r of filtered) {
      const match = byId.get(r.parent ?? r.id);
      for (const name of r[key].length ? r[key] : key === "genres" ? (match?.Genres ?? []) : (match?.Studios?.map((s) => s.Name) ?? []))
        totals.set(name, (totals.get(name) ?? 0) + r.seconds);
    }
    return (
      [...totals]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 4)
        .map(([name]) => name)
        .join(" · ") || "No data yet"
    );
  };
  function change(data: Session[]) {
    if (saveSessions(key, data)) {
      set(data);
      warn(false);
    } else warn(true);
  }
  return (
    <>
      <p>
        Time played on this device since recording began. The latest 2,000 sessions are kept locally. Year in Review also uses estimated time from server
        history.
      </p>
      <div className="studio-actions">
        <select aria-label="Viewing year" className="select" value={year} onChange={(e) => choose(e.target.value)}>
          <option>All</option>
          {[...new Set(rows.map((s) => new Date(s.at).getFullYear()))].map((y) => (
            <option key={y}>{y}</option>
          ))}
        </select>
        <button
          className="chip"
          onClick={() => download(JSON.stringify({ sessions: filtered, ratings: readRatings(id).ratings }, null, 2), "argent-viewing.json", "application/json")}
        >
          Export sessions & ratings
        </button>
      </div>
      <div className="hub-grid">
        <div className="hub-box">
          <strong>{hours.toFixed(1)} hours</strong>
          {filtered.length} sessions
        </div>
        <div className="hub-box">
          <strong>Favorite genres</strong>
          {top("genres")}
        </div>
        <div className="hub-box">
          <strong>Top studios</strong>
          {top("studios")}
        </div>
      </div>
      {error && <p role="alert">Storage full. Your change could not be saved.</p>}
      {filtered.map((s) => (
        <div key={s.at} className="hub-line">
          <div className="hub-grow">
            <Link to={"/details/" + s.id}>{s.title}</Link>
            <small>
              {new Date(s.at).toLocaleString()} · {s.engine}
            </small>
          </div>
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
        </div>
      ))}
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
          Personal picks rated 9+
        </div>
        <div className="hub-box">
          <strong>
            {result.community} of {base.popular.length}
          </strong>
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
  return (
    <>
      <p>Review your recommendation choices. Snoozes last 30 days. Only “Not interested” reduces genre preference.</p>
      {Array.from(new Set([...Object.keys(data), ...Object.keys(items)])).map((k) => (
        <div className="hub-line" key={k}>
          <div className="hub-grow">
            <strong>{data[k]?.title ?? index.find((i) => i.id === k)?.name ?? k}</strong>
            <small>
              {data[k]?.kind ?? "Not interested"} · {new Date(data[k]?.at ?? items[k]).toLocaleDateString()}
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
      <Results id={id} />
      <h2>Confirmed matches</h2>
      {Object.entries(matches).map(([k, v]) => (
        <div key={k} className="hub-line">
          {k} · {index.find((i) => i.id === v)?.name ?? v}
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
      {short.map(([k, v]) => (
        <div className="hub-line" key={k}>
          <Link className="hub-grow" to={"/details/" + v.id}>
            {v.name} · {inventoryLabel(v) || "Season count decreased"}
          </Link>
          {v.peak || v.prior ? (
            <button className="chip" onClick={() => resetInventory(id, v.id)}>
              Accept current counts
            </button>
          ) : null}
        </div>
      ))}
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
  const tracks = useQuery({ queryKey: ["hub", "tracks", id], queryFn: ({ signal }) => collectTracks(signal), enabled: scan, retry: false, staleTime: 600000 });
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
  return (
    <>
      <p>Last successful check · {checkedAt ? new Date(checkedAt).toLocaleString() : "No checks yet"}</p>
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
      {status.error && <p role="alert">{status.error}</p>}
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
      <h2>Reimported titles</h2>
      <p>Reconnect ratings, notes, watchlist entries, reminders and skips. Seasons with ambiguous numbering stay separate.</p>
      {problem && <p role="alert">{problem}</p>}
      {rows
        .filter((v) => !v.missing && v.previousIds?.length)
        .map((v) => (
          <div className="hub-line" key={v.id}>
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
                {v.name} · {list?.length ? issues.join(" and ") + " missing or unlabelled" : "Tracks unknown"}
              </Link>
            ) : null;
          })}
    </>
  );
}
