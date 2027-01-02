import { GapList } from "@/features/hub/Reports";
import { useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { Link, Navigate } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { getItems } from "@/api/jellyfin";
import { landscapeImage, posterImage } from "@/api/images";
import { episodeCode, joinDots } from "@/api/format";
import { createSyncedMap } from "@/api/syncedMap";
import type { BaseItem } from "@/api/types";
import { useAuth } from "@/auth/AuthProvider";
import { Artwork } from "@/components/Artwork";
import { Button } from "@/components/Button";
import { Icon } from "@/components/Icon";
import { ErrorState, Spinner } from "@/components/States";
import { openDialog, openMenu, useManageState, type MenuExtra } from "@/features/manage/store";
import { usePageTitle } from "@/platform/pageTitle";
import { useEpisodeCheck } from "./episodeCheck";
import { describeShow, findProblems, lengthOf, shortPath, type EpisodeFile, type ShowReport } from "./problems";
import "./attention.css";

const PAGE = 2000;
/** Rows a section shows before "Show all". */
const FEW = 8;

/** Every film and show with what this page looks at, and nothing heavier. */
async function readTitles(signal?: AbortSignal): Promise<BaseItem[]> {
  const out: BaseItem[] = [];
  for (let start = 0; ; start += PAGE) {
    const page = await getItems(
      {
        includeItemTypes: ["Movie", "Series"],
        recursive: true,
        sortBy: ["SortName"],
        fields: ["ProviderIds", "Path"],
        enableImageTypes: ["Primary"],
        enableUserData: false,
        collapseBoxSetItems: false,
        startIndex: start,
        limit: PAGE,
      },
      signal,
    );
    out.push(...page.Items);
    if (page.Items.length < PAGE || out.length >= page.TotalRecordCount) return out;
  }
}

/** What you've said is fine as it is, by problem and title. */
const ignored = createSyncedMap<1>({ prefsId: "argent-attention", field: "ignored", storageKey: "argent.attention.ignored", max: 500 });

/** For administrators: what in the library could do with a hand. */
export default function AttentionPage() {
  usePageTitle("Needs attention");
  const { user, isAdmin } = useAuth();
  const userId = user?.Id ?? "";
  const titles = useQuery({ queryKey: ["attention"], queryFn: ({ signal }) => readTitles(signal), enabled: isAdmin, staleTime: 5 * 60_000 });
  const found = useMemo(() => findProblems(titles.data ?? []), [titles.data]);
  const shows = useMemo(() => (titles.data ?? []).filter((i) => i.Type === "Series"), [titles.data]);
  const check = useEpisodeCheck(userId);
  const skip = ignored.use();
  const [showIgnored, setShowIgnored] = useState(false);

  // A file deleted from a show's list: look at that show again once its dialog closes.
  const { dialog } = useManageState();
  const changing = useRef<Pick<BaseItem, "Id" | "Name"> | null>(null);
  const wasOpen = useRef(false);
  const { recheck } = check;
  useEffect(() => {
    const file = dialog?.items[0];
    if (file?.Type === "Episode" && file.SeriesId) changing.current = { Id: file.SeriesId, Name: file.SeriesName ?? "" };
    else if (!dialog && wasOpen.current && changing.current) {
      void recheck(changing.current);
      changing.current = null;
    }
    wasOpen.current = Boolean(dialog);
  }, [dialog, recheck]);

  if (!isAdmin) return <Navigate to="/" replace />;

  const isIgnored = (key: string) => Boolean(skip[key]);
  const visible = <T,>(list: T[], keyOf: (x: T) => string) => (showIgnored ? list : list.filter((x) => !isIgnored(keyOf(x))));
  const toggle = (key: string) => (isIgnored(key) ? ignored.remove(userId, key) : ignored.set(userId, key, 1));

  const unmatched = visible(found.unmatched, (i) => `match:${i.Id}`);
  const noPoster = visible(found.noPoster, (i) => `poster:${i.Id}`);
  const twice = visible(found.twice, (g) => `twice:${g[0].Id}`);
  const clips = visible(found.clips, (i) => `clip:${i.Id}`);
  const episodes = visible(check.result?.shows ?? [], (s) => `show:${s.id}`);
  const all = [
    ...found.unmatched.map((i) => `match:${i.Id}`),
    ...found.noPoster.map((i) => `poster:${i.Id}`),
    ...found.twice.map((g) => `twice:${g[0].Id}`),
    ...found.clips.map((i) => `clip:${i.Id}`),
    ...(check.result?.shows ?? []).map((s) => `show:${s.id}`),
  ];
  const passedOver = all.filter(isIgnored).length;
  const count = unmatched.length + noPoster.length + twice.length + clips.length;

  return (
    <div className="page attention">
      <header className="page-header">
        <div>
          <h1 className="page-title">Needs attention</h1>
          {titles.data && (
            <p className="browse__count">
              {count
                ? `${count} ${count === 1 ? "thing" : "things"} to look at in ${titles.data.length.toLocaleString()} movies and shows`
                : `Nothing to fix in ${titles.data.length.toLocaleString()} movies and shows`}
            </p>
          )}
        </div>
        {passedOver > 0 && (
          <Button variant="secondary" icon={showIgnored ? "eye" : "eyeOff"} onClick={() => setShowIgnored((on) => !on)} aria-pressed={showIgnored}>
            {showIgnored ? "Hide ignored" : `Show ${passedOver} ignored`}
          </Button>
        )}
      </header>
      <GapList />

      {titles.isPending ? (
        <Spinner />
      ) : titles.isError ? (
        <ErrorState error={titles.error} title="Couldn't read the library" onRetry={() => titles.refetch()} />
      ) : (
        <>
          <Section title="No match" hint="Jellyfin couldn't tell what these are, so they have no description, cast or rating." list={unmatched}>
            {(i) => (
              <TitleRow key={i.Id} item={i} ignored={isIgnored(`match:${i.Id}`)} onIgnore={() => toggle(`match:${i.Id}`)}>
                <Button size="sm" icon="search" onClick={() => openDialog("identify", [i])}>
                  Identify
                </Button>
              </TitleRow>
            )}
          </Section>

          <Section title="No poster" hint="These show up as a blank card with their name." list={noPoster}>
            {(i) => (
              <TitleRow key={i.Id} item={i} ignored={isIgnored(`poster:${i.Id}`)} onIgnore={() => toggle(`poster:${i.Id}`)}>
                <Button size="sm" icon="image" onClick={() => openDialog("images", [i])}>
                  Choose a poster
                </Button>
              </TitleRow>
            )}
          </Section>

          <Section
            title="In the library more than once"
            hint="Argent shows a movie with two files once, with both as versions. Delete a copy only if you don't want that file."
            list={twice}
          >
            {(group) => (
              <li key={group[0].Id} className={`attention__group ${isIgnored(`twice:${group[0].Id}`) ? "is-ignored" : ""}`}>
                <div className="attention__group-head">
                  <span className="attention__name">{group[0].Name}</span>
                  <span className="attention__meta">{joinDots([group[0].ProductionYear, `${group.length} copies`])}</span>
                  <Ignore on={isIgnored(`twice:${group[0].Id}`)} onClick={() => toggle(`twice:${group[0].Id}`)} name={group[0].Name} />
                </div>
                <ul className="attention__files">
                  {group.map((i) => (
                    <FileRow key={i.Id} item={i} text={shortPath(i.Path, 3)} meta={i.Type === "Movie" ? lengthOf(i.RunTimeTicks) : ""} />
                  ))}
                </ul>
              </li>
            )}
          </Section>

          <Section title="Clips that became movies" hint="Samples and trailers with an entry of their own, by their file names." list={clips}>
            {(i) => (
              <TitleRow key={i.Id} item={i} ignored={isIgnored(`clip:${i.Id}`)} onIgnore={() => toggle(`clip:${i.Id}`)}>
                <Button size="sm" icon="trash" onClick={() => openDialog("delete", [i])}>
                  Delete
                </Button>
              </TitleRow>
            )}
          </Section>

          {!count && <p className="attention__clear">Every movie and show has a match and a poster, and none is there twice.</p>}

          <section className="attention__section">
            <div className="attention__head attention__head--action">
              <div>
                <h2 className="attention__title">
                  Episodes {check.result && check.done === null && <span className="attention__count">{episodes.length}</span>}
                </h2>
                <p className="attention__hint">Shows with samples or trailers counted as episodes, or with episodes in more than one file.</p>
              </div>
              {check.done === null ? (
                <Button variant={check.result ? "secondary" : "primary"} icon="refresh" onClick={() => void check.run(shows)} disabled={!shows.length}>
                  {check.result ? "Check again" : shows.length === 1 ? "Check 1 show" : `Check ${shows.length} shows`}
                </Button>
              ) : (
                <Button variant="secondary" onClick={check.cancel}>
                  Stop
                </Button>
              )}
            </div>
            {check.done !== null ? (
              <div
                className="attention__progress"
                role="progressbar"
                aria-label="Checking episodes"
                aria-valuemin={0}
                aria-valuemax={shows.length}
                aria-valuenow={check.done}
              >
                <span className="attention__bar">
                  <span style={{ width: `${(check.done / Math.max(1, shows.length)) * 100}%` }} />
                </span>
                {check.done} of {shows.length} shows
              </div>
            ) : (
              check.result && (
                <>
                  {episodes.length ? (
                    <ul className="attention__list">
                      {episodes.map((s) => (
                        <ShowRow key={s.id} report={s} ignored={isIgnored(`show:${s.id}`)} onIgnore={() => toggle(`show:${s.id}`)} />
                      ))}
                    </ul>
                  ) : (
                    <p className="attention__clear">Nothing odd in any show's episodes.</p>
                  )}
                  <p className="attention__when">
                    {joinDots([
                      `Checked ${new Date(check.result.at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}`,
                      check.result.failed > 0 && `${check.result.failed} ${check.result.failed === 1 ? "show" : "shows"} couldn't be read`,
                    ])}
                  </p>
                </>
              )
            )}
          </section>
        </>
      )}
    </div>
  );
}

/** One kind of problem. Not there at all when nothing has it. */
function Section<T>({ title, hint, list, children }: { title: string; hint: string; list: T[]; children: (item: T) => ReactNode }) {
  const [all, setAll] = useState(false);
  if (!list.length) return null;
  const shown = all ? list : list.slice(0, FEW);
  return (
    <section className="attention__section">
      <div className="attention__head">
        <h2 className="attention__title">
          {title} <span className="attention__count">{list.length}</span>
        </h2>
        <p className="attention__hint">{hint}</p>
      </div>
      <ul className="attention__list">{shown.map(children)}</ul>
      {list.length > FEW && (
        <Button variant="ghost" size="sm" onClick={() => setAll((on) => !on)} aria-expanded={all}>
          {all ? "Show fewer" : `Show all ${list.length}`}
        </Button>
      )}
    </section>
  );
}

function Ignore({ on, onClick, name }: { on: boolean; onClick: () => void; name: string }) {
  return (
    <Button
      variant="ghost"
      size="sm"
      onClick={onClick}
      aria-label={on ? `Stop ignoring ${name}` : `Ignore ${name}`}
      title={on ? "List it again" : "This one is fine as it is"}
    >
      {on ? "Stop ignoring" : "Ignore"}
    </Button>
  );
}

function TitleRow({ item, ignored, onIgnore, children }: { item: BaseItem; ignored: boolean; onIgnore: () => void; children: ReactNode }) {
  return (
    <li
      className={`attention__row ${ignored ? "is-ignored" : ""}`}
      onContextMenu={(e) => {
        e.preventDefault();
        openMenu(item, { x: e.clientX, y: e.clientY });
      }}
    >
      <span className="attention__thumb">
        <Artwork image={posterImage(item, 120) ?? landscapeImage(item, 120)} alt="" fallbackLabel="" />
      </span>
      <div className="attention__text">
        <Link className="attention__name" to={`/details/${item.Id}`}>
          {item.Name}
        </Link>
        <span className="attention__meta">{joinDots([item.Type === "Series" ? "Series" : "Movie", item.ProductionYear])}</span>
        <span className="attention__path" title={item.Path}>
          {shortPath(item.Path)}
        </span>
      </div>
      <div className="attention__actions">
        {children}
        <Ignore on={ignored} onClick={onIgnore} name={item.Name} />
      </div>
    </li>
  );
}

/** One file, with the title menu (details, media info, delete) behind its button. */
function FileRow({ item, text, meta, extras }: { item: BaseItem | EpisodeFile; text: string; meta?: string; extras?: MenuExtra[] }) {
  const menu = (e: MouseEvent, fromButton: boolean) => {
    const r = e.currentTarget.getBoundingClientRect();
    openMenu(item as BaseItem, fromButton ? { x: r.right, y: r.bottom } : { x: e.clientX, y: e.clientY }, fromButton, extras);
  };
  return (
    <li
      className="attention__file"
      onContextMenu={(e) => {
        e.preventDefault();
        menu(e, false);
      }}
    >
      <span className="attention__path" title={item.Path}>
        {text}
      </span>
      {meta && <span className="attention__meta">{meta}</span>}
      <button className="attention__more" onClick={(e) => menu(e, true)} aria-label={`Actions for ${text}`} aria-haspopup="menu" title="Actions">
        <Icon name="more" size={18} />
      </button>
    </li>
  );
}

function ShowRow({ report, ignored, onIgnore }: { report: ShowReport; ignored: boolean; onIgnore: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <li className={`attention__group ${ignored ? "is-ignored" : ""}`}>
      <div className="attention__group-head">
        <button className="attention__open" onClick={() => setOpen((on) => !on)} aria-expanded={open}>
          <Icon name="chevronRight" size={16} className={open ? "is-open" : ""} />
          <span className="attention__name">{report.name}</span>
          <span className="attention__meta">{describeShow(report)}</span>
        </button>
        <Link className="btn btn--ghost btn--sm" to={`/details/${report.id}`}>
          <span className="btn__label">Open show</span>
        </Link>
        <Ignore on={ignored} onClick={onIgnore} name={report.name} />
      </div>
      {open && (
        <div className="attention__detail">
          {report.clips.length > 0 && (
            <>
              <h3 className="attention__sub">Clips</h3>
              <ul className="attention__files">
                {report.clips.map((c) => (
                  <FileRow key={c.Id} item={c} text={shortPath(c.Path)} meta={lengthOf(c.RunTimeTicks)} />
                ))}
              </ul>
            </>
          )}
          {report.twice.length > 0 && (
            <>
              <h3 className="attention__sub">More than one file</h3>
              <ul className="attention__files">
                {report.twice.flatMap((files) =>
                  files.map((f, i) => (
                    <FileRow
                      key={f.Id}
                      item={f}
                      text={`${i ? "" : `${joinDots([episodeCode(f as BaseItem), f.Name])}: `}${shortPath(f.Path)}`}
                      meta={lengthOf(f.RunTimeTicks)}
                    />
                  )),
                )}
              </ul>
            </>
          )}
        </div>
      )}
    </li>
  );
}
