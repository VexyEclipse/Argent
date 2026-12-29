import { plans } from "@/features/hub/state";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { plainError } from "@/api/errors";
import { Button } from "@/components/Button";
import { Icon } from "@/components/Icon";
import { showToast } from "@/components/Toast";
import type { TrendEntry } from "@/features/trending/logic";
import { ConnectSeerr } from "./ConnectSeerr";
import { canRequest, describeAsked, describeStanding, openSeasons, seasonInTitle, seerrPage, type SeerrTitle } from "./logic";
import { findTitle, requestTitle } from "./seerr";
import { useSeerr, useSeerrAccount } from "./store";
import type { SeerrTarget } from "./transport";
import "./requests.css";

/**
 * Asking for a title that isn't in the library, among a sheet's buttons: the button, and
 * below them what it opens (signing in, choosing seasons). Nothing without a Jellyseerr.
 */
export function RequestTitle({ entry }: { entry: TrendEntry }) {
  const seerr = useSeerr();
  if (!seerr) return null;
  if (!seerr.target)
    return (
      <a className="btn btn--secondary btn--md" href={seerrPage(seerr.address, entry)} target="_blank" rel="noreferrer">
        <Icon name="plus" size={18} /> <span className="btn__label">Request on Jellyseerr</span>
      </a>
    );
  return <Ask entry={entry} target={seerr.target} address={seerr.address} />;
}

function Ask({ entry, target, address }: { entry: TrendEntry; target: SeerrTarget; address: string }) {
  const qc = useQueryClient();
  const account = useSeerrAccount(target);
  const key = ["seerr", "title", target.userId, target.address, entry.key];
  const found = useQuery({ queryKey: key, queryFn: () => findTitle(target, entry), enabled: Boolean(account.data), staleTime: 60_000, retry: false });
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const title = found.data;

  const ask = async (which: SeerrTitle, seasons: number[]) => {
    setBusy(true);
    try {
      const going = await requestTitle(target, which, seasons);
      const old = plans.read(target.userId)[entry.key];
      plans.set(target.userId, entry.key, {
        entry,
        state: going ? "Requested" : "Awaiting approval",
        date: old?.date ?? (entry as TrendEntry & { date?: string }).date,
      });
      showToast(going ? `Requested ${which.title}. It's on its way.` : `Requested ${which.title}. Someone has to approve it first.`);
      setOpen(false);
    } catch (e) {
      showToast(`Couldn't request it. ${plainError(e)}`);
    } finally {
      setBusy(false);
      void qc.invalidateQueries({ queryKey: key });
    }
  };

  const problem = account.error ?? found.error;
  if (problem)
    return (
      <Note>
        {plainError(problem)}{" "}
        <button className="link-button" onClick={() => void (account.error ? account : found).refetch()}>
          Try again
        </button>
      </Note>
    );
  if (account.isPending || (account.data && found.isPending))
    return (
      <Button variant="secondary" icon="plus" disabled>
        Request
      </Button>
    );
  if (!account.data)
    return (
      <>
        <Button variant="secondary" icon="plus" onClick={() => setOpen((on) => !on)} aria-expanded={open}>
          Request
        </Button>
        {open && (
          <Panel>
            <p className="seerr-panel__text">
              Requests go to Jellyseerr{address ? ` at ${address.replace(/^https?:\/\//, "")}` : ""}. Connect once with your Jellyfin account to make them from
              here.
            </p>
            <ConnectSeerr target={target} onDone={() => void account.changed()} />
          </Panel>
        )}
      </>
    );
  if (!title)
    return (
      <Note>
        Jellyseerr has no clear match for this.{" "}
        {address && (
          <a href={seerrPage(address, entry)} target="_blank" rel="noreferrer">
            Look there
          </a>
        )}
      </Note>
    );
  const asked = describeAsked(title);
  if (!canRequest(title)) return <Note>{asked || describeStanding(title.standing) || "Every season has been requested"}</Note>;
  return (
    <>
      <Button
        variant="secondary"
        icon="plus"
        disabled={busy}
        onClick={() =>
          title.kind === "tv" && title.seasons.length > 1
            ? setOpen((on) => !on)
            : void ask(
                title,
                openSeasons(title).map((s) => s.number),
              )
        }
        aria-expanded={title.kind === "tv" && title.seasons.length > 1 ? open : undefined}
      >
        {busy && !open ? "Requesting…" : title.standing === "open" && !asked ? "Request" : "Request more"}
      </Button>
      {asked && !open && <Note>{asked}</Note>}
      {open && <Seasons title={title} suggested={seasonInTitle(entry.title)} busy={busy} onAsk={(seasons) => void ask(title, seasons)} />}
    </>
  );
}

const Note = ({ children }: { children: ReactNode }) => (
  <p className="seerr-note" role="status">
    {children}
  </p>
);

/** What a button in the sheet opens below it, brought into view: the sheet may already be as tall as the screen. */
function Panel({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.scrollIntoView({ block: "nearest" });
  }, []);
  return (
    <div className="seerr-panel" ref={ref}>
      {children}
    </div>
  );
}

/** Which seasons to ask for: all that are left, or the one the trending title is about. */
function Seasons({ title, suggested, busy, onAsk }: { title: SeerrTitle; suggested?: number; busy: boolean; onAsk: (seasons: number[]) => void }) {
  const left = openSeasons(title).map((s) => s.number);
  const [chosen, setChosen] = useState(() => new Set(suggested && left.includes(suggested) ? [suggested] : left));
  const all = chosen.size === left.length;
  const toggle = (n: number) =>
    setChosen((old) => {
      const next = new Set(old);
      if (!next.delete(n)) next.add(n);
      return next;
    });
  return (
    <Panel>
      <div className="seerr-panel__head">
        <h3 className="seerr-panel__title">{title.title}</h3>
        {left.length > 1 && (
          <button className="link-button" onClick={() => setChosen(new Set(all ? [] : left))}>
            {all ? "Clear all" : "Choose all"}
          </button>
        )}
      </div>
      <ul className="seerr-seasons">
        {title.seasons.map((s) => (
          <li key={s.number}>
            <label className={`seerr-season ${s.standing === "open" ? "" : "is-taken"}`}>
              <input
                type="checkbox"
                checked={s.standing !== "open" || chosen.has(s.number)}
                disabled={s.standing !== "open" || busy}
                onChange={() => toggle(s.number)}
              />
              <span className="seerr-season__name">{s.name}</span>
              <span className="seerr-season__info">
                {s.standing === "open"
                  ? s.episodes
                    ? `${s.episodes} episodes`
                    : ""
                  : s.standing === "available"
                    ? "In the library"
                    : describeStanding(s.standing)}
              </span>
            </label>
          </li>
        ))}
      </ul>
      <Button variant="primary" disabled={!chosen.size || busy} onClick={() => onAsk([...chosen].sort((a, b) => a - b))}>
        {busy ? "Requesting…" : chosen.size === 1 ? "Request 1 season" : `Request ${chosen.size} seasons`}
      </Button>
    </Panel>
  );
}
