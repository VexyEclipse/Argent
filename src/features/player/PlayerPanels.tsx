import { Fragment, useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { rowOf } from "@/api/duplicates";
import { episodeCode, formatRuntime, joinDots } from "@/api/format";
import { getEpisodes, getSeasons } from "@/api/jellyfin";
import type { BaseItem } from "@/api/types";
import { Icon, type IconName } from "@/components/Icon";
import { partHeadings } from "@/features/details/episodes";
import { useFillerIds } from "@/features/filler/store";
import { useEpisodeNames } from "@/features/filler/names";
import type { Menu } from "./PlayerChrome";
import { useMenuPanel } from "./PlayerMenu";
import { keyLabel } from "./playerLogic";
import { readSkipEditorKey, type SubtitleStyle } from "./prefs";

// The player's larger menus: the season's episodes, everything that doesn't fit the bar,
// how subtitles look, and the keyboard shortcuts.

/** The show's episodes, a season at a time, without leaving the player. */
export function EpisodesMenu({ item, onPlay, onClose }: { item: BaseItem; onPlay: (episode: BaseItem) => void; onClose: () => void }) {
  const seriesId = item.SeriesId!;
  const ref = useRef<HTMLDivElement>(null);
  useMenuPanel(ref, onClose);
  const seasons = useQuery({ queryKey: ["seasons", seriesId], queryFn: () => getSeasons(seriesId).then((r) => r.Items), staleTime: 60_000 });
  const own = seasons.data?.find((s) => s.Id === item.SeasonId) ?? seasons.data?.find((s) => s.IndexNumber === item.ParentIndexNumber);
  const [picked, setPicked] = useState<string>();
  const seasonId = picked ?? own?.Id ?? item.SeasonId;
  const episodes = useQuery({
    queryKey: ["episodes", seriesId, seasonId],
    queryFn: () => getEpisodes(seriesId, seasonId).then((r) => r.Items),
    enabled: Boolean(seasonId) && !seasons.isPending,
    staleTime: 30_000,
  });
  const names = useEpisodeNames(seriesId);
  const filler = useFillerIds(seriesId);
  const list = (episodes.data ?? []).filter((e) => e.LocationType !== "Virtual");
  const playing = rowOf(list, item.Id)?.Id;
  const headings = partHeadings(list);

  // Opens on the episode that's playing.
  const ready = Boolean(episodes.data);
  useEffect(() => {
    if (!ready) return;
    const now = ref.current?.querySelector<HTMLElement>("[aria-current='true']") ?? ref.current?.querySelector<HTMLElement>(".pmenu__episode");
    now?.scrollIntoView({ block: "center", behavior: "instant" });
    if (!picked) now?.focus({ preventScroll: true });
  }, [ready, seasonId, picked]);

  return (
    <div className="pmenu pmenu--wide" ref={ref} role="dialog" aria-label="Episodes" data-nav-trap>
      <div className="pmenu__title">Episodes</div>
      {(seasons.data?.length ?? 0) > 1 && (
        <div className="pmenu__seasons" role="group" aria-label="Season">
          {seasons.data!.map((s) => (
            <button key={s.Id} className={`chip ${s.Id === seasonId ? "is-active" : ""}`} aria-pressed={s.Id === seasonId} onClick={() => setPicked(s.Id)}>
              {s.Name}
            </button>
          ))}
        </div>
      )}
      <div className="pmenu__list">
        {episodes.isError || seasons.isError ? (
          <p className="pmenu__note">
            Couldn't load the episodes.{" "}
            <button
              className="pmenu__retry"
              onClick={() => {
                if (seasons.isError) seasons.refetch();
                if (episodes.isError) episodes.refetch();
              }}
            >
              Try again
            </button>
          </p>
        ) : !episodes.data ? (
          <p className="pmenu__note" role="status">
            Loading…
          </p>
        ) : (
          list.map((e) => {
            const now = e.Id === playing;
            const done = e.UserData?.PlayedPercentage ?? 0;
            return (
              <Fragment key={e.Id}>
              {headings.has(e.Id) && <div className="pmenu__part">{headings.get(e.Id)}</div>}
              <button
                className={`pmenu__item pmenu__episode ${now ? "is-active" : ""}`}
                aria-current={now || undefined}
                onClick={() => (now ? onClose() : onPlay(e))}
              >
                <span className="pmenu__check">{now ? <Icon name="play" size={14} /> : e.UserData?.Played && <Icon name="check" size={16} />}</span>
                <span className="pmenu__label">
                  <span>
                    {e.IndexNumber !== undefined ? `${e.IndexNumber}. ` : ""}
                    {names.get(e.Id) ?? e.Name}
                  </span>
                  <span className="pmenu__detail">
                    {joinDots([now && "Playing now", formatRuntime(e.RunTimeTicks), filler.has(e.Id) && "Filler", !now && e.UserData?.Played && "Watched"])}
                  </span>
                  {!now && done > 0 && (
                    <span className="pmenu__progress">
                      <span style={{ width: `${done}%` }} />
                    </span>
                  )}
                </span>
              </button>
              </Fragment>
            );
          })
        )}
      </div>
    </div>
  );
}

export interface MoreRow {
  menu: Exclude<Menu, null>;
  icon: IconName;
  label: string;
  detail?: string;
  /** Has a button of its own where the bar has room for it. */
  narrowOnly?: boolean;
}

/** What doesn't have a button on the bar, or doesn't here because there's no room. */
export function MoreMenu({ rows, onPick, onClose }: { rows: MoreRow[]; onPick: (m: Exclude<Menu, null>) => void; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useMenuPanel(ref, onClose);
  return (
    <div className="pmenu" ref={ref} role="dialog" aria-label="More" data-nav-trap>
      <div className="pmenu__title">More</div>
      <div className="pmenu__list">
        {rows.map((r) => (
          <button key={r.menu} className={`pmenu__item ${r.narrowOnly ? "pc--narrow" : ""}`} onClick={() => onPick(r.menu)}>
            <span className="pmenu__check">
              <Icon name={r.icon} size={18} />
            </span>
            <span className="pmenu__label">
              {r.label}
              {r.detail && <span className="pmenu__detail">{r.detail}</span>}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

const SIZES: [SubtitleStyle["size"], string][] = [
  [0.8, "Small"],
  [1, "Normal"],
  [1.3, "Large"],
  [1.6, "Largest"],
];
const BACKS: [SubtitleStyle["back"], string][] = [
  ["box", "Box"],
  ["outline", "Outline"],
  ["shadow", "Shadow"],
];
const COLOURS: [SubtitleStyle["colour"], string][] = [
  ["white", "White"],
  ["yellow", "Yellow"],
];

/** How Argent draws subtitles. They change on screen as you choose. */
export function SubtitleStyleMenu({
  style,
  styled,
  onChange,
  onClose,
}: {
  style: SubtitleStyle;
  /** The track playing brings its own fonts and colours, or is part of the picture. */
  styled: boolean;
  onChange: (patch: Partial<SubtitleStyle>) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useMenuPanel(ref, onClose);
  const group = <T extends string | number>(label: string, options: [T, string][], value: T, pick: (v: T) => void) => (
    <div className="pmenu__set">
      <span className="pmenu__set-label">{label}</span>
      <div className="pmenu__choices" role="radiogroup" aria-label={label}>
        {options.map(([v, l]) => (
          <button key={String(v)} role="radio" aria-checked={v === value} className={`chip ${v === value ? "is-active" : ""}`} onClick={() => pick(v)}>
            {l}
          </button>
        ))}
      </div>
    </div>
  );
  return (
    <div className="pmenu" ref={ref} role="dialog" aria-label="Subtitle style" data-nav-trap>
      <div className="pmenu__title">Subtitle style</div>
      <div className="pmenu__sets">
        {group("Size", SIZES, style.size, (size) => onChange({ size }))}
        {group("Behind the text", BACKS, style.back, (back) => onChange({ back }))}
        {group("Colour", COLOURS, style.colour, (colour) => onChange({ colour }))}
      </div>
      <div className="pmenu__footer">
        <span className="pmenu__hint">
          {styled
            ? "The subtitles playing now come with their own look, so this applies to other ones."
            : "Saved on this device, for everything you watch in this player."}
        </span>
      </div>
    </div>
  );
}

/** Every key the player listens for. */
export function ShortcutsPanel({ episodes, onClose }: { episodes: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useMenuPanel(ref, onClose);
  const rows: [string[], string][] = [
    [["Space", "K"], "Play or pause"],
    [["←", "→"], "Back or forward 10 seconds"],
    [["J", "L"], "Back or forward 10 seconds"],
    [["↑", "↓"], "Volume"],
    [["M"], "Mute"],
    [["F"], "Full screen"],
    [["C"], "Subtitles on or off"],
    [["S"], "Skip the intro, recap or credits"],
    [["Page Up"], "Next chapter"],
    ...(episodes
      ? ([
          [["Shift+N"], "Next episode"],
          [["Shift+P"], "Previous episode"],
        ] as [string[], string][])
      : []),
    [[keyLabel(readSkipEditorKey())], "Skip editor"],
    [["Esc"], "Close a menu, leave full screen, then leave the player"],
    [["?"], "This list"],
  ];
  return (
    <div className="pmenu pmenu--keys" ref={ref} role="dialog" aria-label="Keyboard shortcuts" data-nav-trap>
      <div className="pmenu__head">
        <div className="pmenu__title">Keyboard shortcuts</div>
        <button className="pc__btn pc__btn--sm" onClick={onClose} aria-label="Close">
          <Icon name="close" size={16} />
        </button>
      </div>
      <dl className="pmenu__keys">
        {rows.map(([keys, what]) => (
          <div key={keys[0]}>
            <dt>
              {keys.map((k) => (
                <kbd key={k} className="kbd">
                  {k}
                </kbd>
              ))}
            </dt>
            <dd>{what}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/** "Season 2, episode 5" beside the button, for a screen reader. */
export const episodesLabel = (item: BaseItem) => `Episodes (playing ${episodeCode(item) || item.Name})`;
