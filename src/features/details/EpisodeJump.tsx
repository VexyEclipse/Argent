import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { episodeCode, joinDots } from "@/api/format";
import { getEpisodes } from "@/api/jellyfin";
import type { BaseItem } from "@/api/types";
import { Icon } from "@/components/Icon";
import { useEpisodeNames } from "@/features/filler/names";
import { findEpisodes } from "./jump";

/** Long shows: type an episode's number ("113", "S2E5") or its title, and go to it in the list. */
export function EpisodeJump({ seriesId, season, onPick }: { seriesId: string; season?: number; onPick: (episode: BaseItem) => void }) {
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [wanted, setWanted] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  const all = useQuery({
    queryKey: ["episodes", seriesId, "all"],
    queryFn: () => getEpisodes(seriesId).then((r) => r.Items),
    enabled: wanted,
    staleTime: 60_000,
  });
  const names = useEpisodeNames(seriesId);
  const matches = useMemo(
    () =>
      findEpisodes(
        (all.data ?? []).filter((e) => e.LocationType !== "Virtual"),
        text,
        season,
        (e) => names.get(e.Id) ?? e.Name,
      ),
    [all.data, text, season, names],
  );
  const showing = open && Boolean(text.trim());

  useEffect(() => {
    if (!showing) return;
    const away = (e: Event) => !ref.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("pointerdown", away);
    document.addEventListener("focusin", away);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("focusin", away);
    };
  }, [showing]);

  const pick = (episode: BaseItem) => {
    setText("");
    setOpen(false);
    onPick(episode);
  };

  // Up and down go between the box and its matches; everywhere else they're the page's.
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape" && (showing || text)) {
      e.preventDefault();
      e.stopPropagation();
      setText("");
      setOpen(false);
      input.current?.focus();
      return;
    }
    if (!showing || (e.key !== "ArrowDown" && e.key !== "ArrowUp")) return;
    const stops = [input.current!, ...ref.current!.querySelectorAll<HTMLElement>(".jump__match")];
    const next = stops[stops.indexOf(document.activeElement as HTMLElement) + (e.key === "ArrowDown" ? 1 : -1)];
    if (!next) return;
    e.preventDefault();
    e.stopPropagation();
    next.focus();
  };

  const status = !showing
    ? ""
    : all.isError
      ? "Couldn't load the episodes. Try again in a moment."
      : !all.data
        ? "Looking…"
        : !matches.length
          ? "No episode by that number or title."
          : "";

  return (
    <div className="jump" ref={ref} onKeyDown={onKeyDown}>
      <form
        role="search"
        aria-label="Go to an episode"
        onSubmit={(e) => {
          e.preventDefault();
          if (all.isError) void all.refetch();
          else if (matches[0]) pick(matches[0].episode);
        }}
      >
        <Icon name="search" size={15} />
        <input
          ref={input}
          className="input jump__input"
          type="text"
          enterKeyHint="go"
          autoComplete="off"
          spellCheck={false}
          placeholder="Go to episode"
          aria-label="Go to an episode, by number or title"
          aria-controls={showing ? listId : undefined}
          aria-expanded={showing}
          value={text}
          onFocus={() => {
            setWanted(true);
            setOpen(true);
          }}
          onChange={(e) => {
            setText(e.target.value);
            setOpen(true);
          }}
        />
      </form>
      {showing && (
        <div className="jump__panel" id={listId}>
          {matches.map(({ episode, overall }) => (
            <button key={episode.Id} type="button" className="jump__match" onClick={() => pick(episode)}>
              <span className="jump__name">{names.get(episode.Id) ?? episode.Name}</span>
              <span className="jump__where">
                {joinDots([
                  episodeCode(episode) || episode.SeasonName,
                  overall !== undefined && `Episode ${overall} of the show`,
                  episode.UserData?.Played && "Watched",
                ])}
              </span>
            </button>
          ))}
          <p className="jump__status" role="status">
            {status}
          </p>
        </div>
      )}
    </div>
  );
}
