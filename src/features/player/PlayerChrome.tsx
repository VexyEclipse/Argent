import { useRef, type ReactNode } from "react";
import { logoImage } from "@/api/images";
import { episodeCode, formatClock, trackTitle } from "@/api/format";
import type { BaseItem } from "@/api/types";
import { Icon } from "@/components/Icon";
import { FillerBadge } from "@/features/filler/FillerBadge";
import { useEpisodeTitle } from "@/features/filler/names";
import { useFillerIds } from "@/features/filler/store";
import type { Platform } from "@/platform/platform";
import { QUALITY_OPTIONS } from "./deviceProfile";
import type { StreamInfo } from "./playback";
import { streamsOfType, subtitleIsText } from "./playback";
import type { SoundPrefs } from "./audioEffects";
import { PlayerMenu, useMenuPanel } from "./PlayerMenu";
import { EpisodesMenu, episodesLabel, MoreMenu, ShortcutsPanel, SubtitleStyleMenu, type MoreRow } from "./PlayerPanels";
import type { SubtitleStyle } from "./prefs";
import { SLEEP_MINUTES, sleepIn, sleepLabel, type SleepTimer } from "./sleepTimer";
import { chapterIndexAt } from "./playerLogic";
import { Seekbar } from "./Seekbar";
import { versionLabel, versionOption } from "./streamPlan";

export type Menu =
  | "audio"
  | "subtitles"
  | "subtitle-style"
  | "quality"
  | "speed"
  | "version"
  | "sound"
  | "episodes"
  | "chapters"
  | "more"
  | "sleep"
  | "shortcuts"
  | "info"
  | "cast"
  | null;

export const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];

const METHOD_LABELS = { DirectPlay: "Direct Play", DirectStream: "Direct Stream", Transcode: "Transcoding" } as const;

const speedLabel = (rate: number) => (rate === 1 ? "Normal" : `${rate}×`);

/** The top bar: back, title, casting, playback info. */
export function TopBar(props: {
  item: BaseItem | undefined;
  menu: Menu;
  setMenu: (m: Menu) => void;
  onBack: () => void;
  badge?: ReactNode;
  /** This title can be moved to a Chromecast. */
  canCast: boolean;
  onMouseUp: (e: React.MouseEvent) => void;
}) {
  const { item, menu, setMenu } = props;
  const logo = item ? logoImage(item, 500) : null;
  const filler = useFillerIds(item?.Type === "Episode" ? item.SeriesId : undefined);
  const title = useEpisodeTitle(item);
  return (
    <div className="pc pc--top" onMouseUp={props.onMouseUp}>
      <button className="pc__btn" onClick={props.onBack} aria-label="Back">
        <Icon name="chevronLeft" size={26} />
      </button>
      <div className="pc__title">
        {item?.Type === "Episode" ? (
          <>
            <span className="pc__series">{item.SeriesName}</span>
            <span className="pc__episode">
              {episodeCode(item)}
              {filler.has(item.Id) ? <FillerBadge /> : " · "}
              {title}
            </span>
          </>
        ) : logo ? (
          <img className="pc__logo" src={logo.url} alt={item?.Name} />
        ) : (
          <span className="pc__series">{item?.Name}</span>
        )}
      </div>
      {props.badge}
      {props.canCast && (
        <button
          className={`pc__btn pc__menu-trigger ${menu === "cast" ? "is-active" : ""}`}
          onClick={() => setMenu(menu === "cast" ? null : "cast")}
          aria-label="Play on a TV"
          aria-haspopup="dialog"
          aria-expanded={menu === "cast"}
          title="Play on a TV"
          data-menu="cast"
        >
          <Icon name="cast" size={22} />
        </button>
      )}
      <button
        className={`pc__btn pc__menu-trigger ${menu === "info" ? "is-active" : ""}`}
        onClick={() => setMenu(menu === "info" ? null : "info")}
        aria-label="Playback info"
        data-menu="info"
      >
        <Icon name="info" size={22} />
      </button>
    </div>
  );
}

export interface BottomBarProps {
  item: BaseItem | undefined;
  stream: StreamInfo | null;
  platform: Platform;
  menu: Menu;
  setMenu: (m: Menu) => void;
  current: number;
  duration: number;
  buffered: number;
  playing: boolean;
  volume: number;
  muted: boolean;
  rate: number;
  quality: number;
  fullscreen: boolean;
  hasPrev: boolean;
  hasNext: boolean;
  subOffset: number;
  setSubOffset: (fn: (o: number) => number) => void;
  subtitlesAdjustable: boolean;
  onMouseUp: (e: React.MouseEvent) => void;
  onSeek: (seconds: number) => void;
  onScrub: (scrubbing: boolean) => void;
  onSeekBy: (seconds: number) => void;
  onTogglePlay: () => void;
  onPrev: () => void;
  onNext: () => void;
  onToggleMute: () => void;
  onVolume: (v: number) => void;
  onSubtitle: (index: number) => void;
  onAudio: (index: number) => void;
  onSpeed: (rate: number) => void;
  onQuality: (bitrate: number) => void;
  onVersion: (sourceId: string) => void;
  onPip?: () => void;
  onFullscreen: () => void;
  sound: SoundPrefs;
  /** False where the browser plays the stream itself and Web Audio can't reach its sound. */
  soundSupported: boolean;
  onSound: (patch: Partial<SoundPrefs>) => void;
  subtitleStyle: SubtitleStyle;
  onSubtitleStyle: (patch: Partial<SubtitleStyle>) => void;
  /** The subtitles on now are drawn by Argent, so the style applies to them. */
  subtitlesOurs: boolean;
  /** Picks up another episode of the show. Not given where the queue isn't yours to change. */
  onEpisode?: (episode: BaseItem) => void;
  sleep: SleepTimer;
  /** Not given in a group: pausing would pause everyone. */
  onSleep?: (timer: SleepTimer) => void;
}

/** Seekbar, transport and the track, speed, quality and version menus. */
export function BottomBar(p: BottomBarProps) {
  const { stream, menu, setMenu } = p;
  const audioStreams = streamsOfType(stream?.source, "Audio");
  const subtitleStreams = streamsOfType(stream?.source, "Subtitle");
  const versions = stream?.versions ?? [];
  const chapters = p.item?.Chapters ?? [];
  const chapterNow = chapterIndexAt(chapters, p.current + 0.5);
  const showEpisodes = Boolean(p.onEpisode && p.item?.Type === "Episode" && p.item.SeriesId);
  const hasQuality = Boolean(stream && !stream.offline);
  // `wide`: only where the bar has room; the rest of the time it's a row under More.
  const trigger = (
    m: Exclude<Menu, null>,
    icon: Parameters<typeof Icon>[0]["name"],
    label: string,
    title: string,
    opts: { wide?: boolean; text?: string } = {},
  ) => (
    <button
      className={`pc__btn pc__menu-trigger ${opts.wide ? "pc--wide" : ""} ${menu === m ? "is-active" : ""}`}
      onClick={() => setMenu(menu === m ? null : m)}
      aria-label={label}
      aria-haspopup="dialog"
      aria-expanded={menu === m}
      title={title}
      data-menu={m}
    >
      {opts.text ? <span className="pc__btn-text">{opts.text}</span> : <Icon name={icon} size={22} />}
    </button>
  );
  const moreRows: (MoreRow | false)[] = [
    versions.length > 1 && {
      menu: "version",
      icon: "layers",
      label: "Version",
      detail: stream ? versionLabel(stream.source, versions.indexOf(stream.source)) : undefined,
      narrowOnly: true,
    },
    { menu: "speed", icon: "speed", label: "Speed", detail: speedLabel(p.rate), narrowOnly: true },
    { menu: "sound", icon: "sound", label: "Sound", detail: "Dialogue boost and volume levelling", narrowOnly: true },
    hasQuality && { menu: "quality", icon: "sliders", label: "Quality", detail: QUALITY_OPTIONS.find((q) => q.bitrate === p.quality)?.label, narrowOnly: true },
    Boolean(p.onSleep) && { menu: "sleep", icon: "moon", label: "Sleep timer", detail: sleepLabel(p.sleep) },
    { menu: "subtitle-style", icon: "subtitles", label: "Subtitle style", detail: "Size, colour and background" },
    p.platform === "desktop" && { menu: "shortcuts", icon: "keyboard", label: "Keyboard shortcuts" },
  ];

  return (
    <div className="pc pc--bottom" onMouseUp={p.onMouseUp}>
      {p.item && <Seekbar item={p.item} mediaSourceId={stream?.source.Id} current={p.current} duration={p.duration} buffered={p.buffered} onSeek={p.onSeek} onScrub={p.onScrub} />}
      <div className="pc__row">
        <div className="pc__group">
          {p.hasPrev && (
            <button
              className="pc__btn pc__prev"
              onClick={p.onPrev}
              aria-label={p.item?.Type === "Episode" ? "Previous episode" : "Previous"}
              title="Previous (Shift+P)"
            >
              <Icon name="skipPrev" size={22} />
            </button>
          )}
          <button className="pc__btn" onClick={() => p.onSeekBy(-10)} aria-label="Back 10 seconds" title="Back 10s (←)">
            <Icon name="replay10" size={26} />
          </button>
          <button className="pc__btn pc__play" onClick={p.onTogglePlay} aria-label={p.playing ? "Pause" : "Play"} title={p.playing ? "Pause (Space)" : "Play (Space)"}>
            <Icon name={p.playing ? "pause" : "play"} size={30} />
          </button>
          <button className="pc__btn" onClick={() => p.onSeekBy(10)} aria-label="Forward 10 seconds" title="Forward 10s (→)">
            <Icon name="forward10" size={26} />
          </button>
          {p.hasNext && (
            <button className="pc__btn" onClick={p.onNext} aria-label={p.item?.Type === "Episode" ? "Next episode" : "Next"} title="Next (Shift+N)">
              <Icon name="skipNext" size={22} />
            </button>
          )}
          <div className="pc__volume">
            <button className="pc__btn" onClick={p.onToggleMute} aria-label={p.muted ? "Unmute" : "Mute"} title="Mute (M)">
              <Icon name={p.muted || p.volume === 0 ? "volumeOff" : "volume"} size={22} />
            </button>
            <input
              className="pc__volume-range"
              type="range"
              min={0}
              max={1}
              step={0.02}
              value={p.muted ? 0 : p.volume}
              onChange={(e) => p.onVolume(Number(e.target.value))}
              aria-label="Volume"
              style={{ ["--fill" as string]: `${(p.muted ? 0 : p.volume) * 100}%` }}
            />
          </div>
          <span className="pc__time">
            {formatClock(p.current)} <span className="pc__time-sep">/</span> {formatClock(p.duration)}
          </span>
        </div>

        <div className="pc__group pc__group--end">
          {subtitleStreams.length > 0 && trigger("subtitles", "subtitles", "Subtitles", "Subtitles (C)")}
          {audioStreams.length > 1 && trigger("audio", "audio", "Audio track", "Audio")}
          {showEpisodes && trigger("episodes", "list", episodesLabel(p.item!), "Episodes")}
          {chapters.length > 1 && trigger("chapters", "chapters", "Chapters", "Chapters")}
          {versions.length > 1 && trigger("version", "layers", "Version", "Version", { wide: true })}
          {trigger("sound", "sound", "Sound: dialogue boost and volume levelling", "Sound", { wide: true })}
          {trigger("speed", "speed", `Playback speed: ${speedLabel(p.rate)}`, "Speed", { wide: true, text: p.rate === 1 ? undefined : speedLabel(p.rate) })}
          {hasQuality && trigger("quality", "sliders", "Quality", "Quality", { wide: true })}
          {trigger("more", p.sleep ? "moon" : "more", p.sleep ? `More (sleep timer: ${sleepLabel(p.sleep)})` : "More", "More")}
          {p.onPip && (
            <button className="pc__btn" onClick={p.onPip} aria-label="Picture in picture" title="Picture in picture">
              <Icon name="pip" size={22} />
            </button>
          )}
          {p.platform !== "tv" && (
            <button className="pc__btn" onClick={p.onFullscreen} aria-label={p.fullscreen ? "Exit full screen" : "Full screen"} title="Full screen (F)">
              <Icon name={p.fullscreen ? "fullscreenExit" : "fullscreen"} size={22} />
            </button>
          )}
        </div>
      </div>

      {menu === "subtitles" && stream && (
        <PlayerMenu
          title="Subtitles"
          value={stream.subtitleIndex ?? -1}
          onChange={p.onSubtitle}
          onClose={() => setMenu(null)}
          options={[
            { value: -1, label: "Off" },
            ...subtitleStreams.map((s) => ({
              value: s.Index,
              label: trackTitle(s),
              detail: [s.IsForced && "Forced", s.IsExternal && "External", !subtitleIsText(s) && "Burned in"].filter(Boolean).join(" · ") || undefined,
            })),
          ]}
          footer={
            <>
              <button className="pmenu__link" onClick={() => setMenu("subtitle-style")}>
                Size and style
              </button>
              {p.subtitlesAdjustable ? (
                <div className="pmenu__offset">
                  <span>Sync</span>
                  <button className="pc__btn pc__btn--sm" onClick={() => p.setSubOffset((o) => Math.round((o - 0.1) * 10) / 10)} aria-label="Subtitles earlier">
                    −
                  </button>
                  <span className="pmenu__offset-value">
                    {p.subOffset > 0 ? "+" : ""}
                    {p.subOffset.toFixed(1)}s
                  </span>
                  <button className="pc__btn pc__btn--sm" onClick={() => p.setSubOffset((o) => Math.round((o + 0.1) * 10) / 10)} aria-label="Subtitles later">
                    +
                  </button>
                  {p.subOffset !== 0 && (
                    <button className="pmenu__reset" onClick={() => p.setSubOffset(() => 0)}>
                      Reset
                    </button>
                  )}
                </div>
              ) : stream.subtitleIndex !== undefined && stream.subtitleIndex >= 0 ? (
                <span className="pmenu__hint">Burned-in subtitles can't be re-timed.</span>
              ) : null}
            </>
          }
        />
      )}
      {menu === "audio" && stream && (
        <PlayerMenu
          title="Audio"
          value={stream.audioIndex ?? -1}
          onChange={p.onAudio}
          onClose={() => setMenu(null)}
          options={audioStreams.map((s) => ({ value: s.Index, label: trackTitle(s), detail: s.IsDefault ? "Default" : undefined }))}
        />
      )}
      {menu === "version" && stream && (
        <PlayerMenu
          title="Version"
          value={stream.source.Id}
          onChange={p.onVersion}
          onClose={() => setMenu(null)}
          options={versions.map((v, i) => {
            const { label, detail } = versionOption(v, i);
            return { value: v.Id, label, detail: detail || undefined };
          })}
        />
      )}
      {menu === "sound" && <SoundMenu sound={p.sound} supported={p.soundSupported} onChange={p.onSound} onClose={() => setMenu(null)} />}
      {menu === "speed" && (
        <PlayerMenu
          title="Speed"
          value={p.rate}
          onChange={p.onSpeed}
          onClose={() => setMenu(null)}
          options={SPEEDS.map((s) => ({ value: s, label: speedLabel(s) }))}
        />
      )}
      {menu === "episodes" && showEpisodes && <EpisodesMenu item={p.item!} onPlay={p.onEpisode!} onClose={() => setMenu(null)} />}
      {menu === "chapters" && (
        <PlayerMenu
          title="Chapters"
          value={chapterNow}
          onChange={(i) => {
            setMenu(null);
            p.onSeek(chapters[i].StartPositionTicks / 10_000_000);
          }}
          onClose={() => setMenu(null)}
          options={chapters.map((c, i) => ({ value: i, label: c.Name || `Chapter ${i + 1}`, detail: formatClock(c.StartPositionTicks / 10_000_000) }))}
        />
      )}
      {menu === "more" && <MoreMenu rows={moreRows.filter((r): r is MoreRow => Boolean(r))} onPick={setMenu} onClose={() => setMenu(null)} />}
      {menu === "sleep" && p.onSleep && (
        <PlayerMenu
          title="Sleep timer"
          value={p.sleep === "end" ? -1 : p.sleep ? -2 : 0}
          onChange={(m) => {
            setMenu(null);
            p.onSleep!(m === -1 ? "end" : m > 0 ? sleepIn(m) : m === 0 ? null : p.sleep);
          }}
          onClose={() => setMenu(null)}
          options={[
            { value: 0, label: "Off" },
            ...(p.sleep && p.sleep !== "end" ? [{ value: -2, label: sleepLabel(p.sleep) }] : []),
            { value: -1, label: p.item?.Type === "Episode" ? "End of this episode" : "End of this movie" },
            ...SLEEP_MINUTES.map((m) => ({ value: m, label: `${m} minutes` })),
          ]}
        />
      )}
      {menu === "subtitle-style" && (
        <SubtitleStyleMenu
          style={p.subtitleStyle}
          styled={!p.subtitlesOurs && (stream?.subtitleIndex ?? -1) >= 0}
          onChange={p.onSubtitleStyle}
          onClose={() => setMenu(null)}
        />
      )}
      {menu === "shortcuts" && <ShortcutsPanel episodes={p.item?.Type === "Episode"} onClose={() => setMenu(null)} />}
      {menu === "quality" && (
        <PlayerMenu
          title="Quality"
          value={p.quality}
          onChange={p.onQuality}
          onClose={() => setMenu(null)}
          options={QUALITY_OPTIONS.map((q) => ({
            value: q.bitrate,
            label: q.label,
            detail: q.bitrate === QUALITY_OPTIONS[0].bitrate ? "Direct play when possible" : undefined,
          }))}
        />
      )}
    </div>
  );
}

/** Switches for the sound effects, in the player's menu style. */
function SoundMenu({ sound, supported, onChange, onClose }: { sound: SoundPrefs; supported: boolean; onChange: (patch: Partial<SoundPrefs>) => void; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useMenuPanel(ref, onClose);
  const rows: [keyof SoundPrefs, string, string][] = [
    ["dialogue", "Dialogue boost", "Clearer voices over music and effects"],
    ["level", "Volume levelling", "Evens out loud and quiet scenes"],
  ];
  return (
    <div className="pmenu" ref={ref} role="dialog" aria-label="Sound" data-nav-trap>
      <div className="pmenu__title">Sound</div>
      <div className="pmenu__list">
        {rows.map(([key, label, detail]) => (
          <button
            key={key}
            role="switch"
            aria-checked={sound[key]}
            className={`pmenu__item ${sound[key] ? "is-active" : ""}`}
            onClick={() => onChange({ [key]: !sound[key] })}
            disabled={!supported}
          >
            <span className="pmenu__check">{sound[key] && <Icon name="check" size={16} />}</span>
            <span className="pmenu__label">
              {label}
              <span className="pmenu__detail">{detail}</span>
            </span>
          </button>
        ))}
      </div>
      {!supported && (
        <div className="pmenu__footer">
          <span className="pmenu__hint">Not available for this stream on this device.</span>
        </div>
      )}
    </div>
  );
}

/** What's playing and how: the method, why the server converts, the tracks and bitrate. */
export function PlaybackInfo({ stream, onCopyDiagnostics }: { stream: StreamInfo; onCopyDiagnostics: () => void }) {
  const video = streamsOfType(stream.source, "Video")[0];
  const audio = streamsOfType(stream.source, "Audio").find((a) => a.Index === stream.audioIndex);
  const rows: [string, ReactNode][] = [
    ["Method", stream.offline ? "Downloaded" : METHOD_LABELS[stream.method]],
    ...(stream.transcodeReasons.length ? [["Reason", stream.transcodeReasons.map((r) => r.replace(/([a-z])([A-Z])/g, "$1 $2")).join(", ")] as [string, ReactNode]] : []),
    ...(stream.versions.length > 1 ? [["Version", versionLabel(stream.source, stream.versions.indexOf(stream.source))] as [string, ReactNode]] : []),
    ["Container", stream.source.Container?.toUpperCase()],
    ...(video ? [["Video", trackTitle(video)] as [string, ReactNode]] : []),
    ...(audio ? [["Audio", trackTitle(audio)] as [string, ReactNode]] : []),
    ...(stream.source.Bitrate ? [["Bitrate", `${(stream.source.Bitrate / 1_000_000).toFixed(1)} Mbps`] as [string, ReactNode]] : []),
  ];
  return (
    <div className="pinfo fade-in" role="dialog" aria-label="Playback info">
      <div className="pmenu__title">Playback</div>
      <dl>
        {rows.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      <button className="pmenu__reset pinfo__copy" onClick={onCopyDiagnostics}>
        <Icon name="copy" size={14} /> Copy diagnostics
      </button>
    </div>
  );
}
