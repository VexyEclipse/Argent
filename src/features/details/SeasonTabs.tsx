import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import type { BaseItem } from "@/api/types";
import { Icon } from "@/components/Icon";
import { scrollBehavior } from "@/platform/motion";
import { usePlatform } from "@/platform/platform";

interface Props {
  seasons: BaseItem[];
  selectedId?: string;
  /** Your score for a season, if you gave one. */
  scoreOf: (id: string) => number | undefined;
  onSelect: (id: string) => void;
  onMenu?: (season: BaseItem, e: MouseEvent) => void;
}

/**
 * The seasons, one tab each, on one line. A long show's run off the side: the edge fades to
 * say so, a mouse gets arrows, and the season you're on is always brought into view.
 */
export function SeasonTabs({ seasons, selectedId, scoreOf, onSelect, onMenu }: Props) {
  const platform = usePlatform();
  const strip = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ start: true, end: true });

  const measure = useCallback(() => {
    const el = strip.current;
    if (!el) return;
    const start = el.scrollLeft <= 4;
    const end = el.scrollLeft + el.clientWidth >= el.scrollWidth - 4;
    setEdges((prev) => (prev.start === start && prev.end === end ? prev : { start, end }));
  }, []);

  useEffect(() => {
    const el = strip.current;
    if (!el) return;
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [measure, seasons]);

  // Only along the strip: scrollIntoView would move the page as well.
  const placed = useRef(false);
  useEffect(() => {
    const el = strip.current;
    const tab = el?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!el || !tab) return;
    el.scrollTo({ left: tab.offsetLeft - (el.clientWidth - tab.offsetWidth) / 2, behavior: placed.current ? scrollBehavior() : "instant" });
    placed.current = true;
  }, [selectedId, seasons.length]);

  const page = (dir: 1 | -1) => strip.current?.scrollBy({ left: dir * strip.current.clientWidth * 0.8, behavior: scrollBehavior() });

  // Arrow keys go from tab to tab. A TV's remote has its own way of moving about.
  const onKeyDown = (e: KeyboardEvent) => {
    if (platform === "tv") return;
    const i = seasons.findIndex((s) => s.Id === selectedId);
    const to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: seasons.length - 1 }[e.key];
    if (to === undefined || !seasons[to]) return;
    e.preventDefault();
    onSelect(seasons[to].Id);
    strip.current?.querySelectorAll<HTMLElement>('[role="tab"]')[to]?.focus({ preventScroll: true });
  };

  return (
    <div className="seasons__strip" data-start={edges.start || undefined} data-end={edges.end || undefined}>
      {!edges.start && (
        <button className="seasons__arrow seasons__arrow--prev" onClick={() => page(-1)} aria-label="Earlier seasons" tabIndex={-1}>
          <Icon name="chevronLeft" size={20} />
        </button>
      )}
      <div className="seasons__tabs" role="tablist" aria-label="Seasons" ref={strip} onScroll={measure} onKeyDown={onKeyDown} data-nav-row>
        {seasons.map((s) => {
          const score = scoreOf(s.Id);
          const on = s.Id === selectedId;
          return (
            <button
              key={s.Id}
              role="tab"
              aria-selected={on}
              aria-controls="season-episodes"
              // One stop for the Tab key; the arrows do the rest.
              tabIndex={on || platform === "tv" ? 0 : -1}
              className={`seasons__tab ${on ? "is-active" : ""}`}
              onClick={() => onSelect(s.Id)}
              onContextMenu={onMenu && ((e) => onMenu(s, e))}
            >
              {s.Name}
              {score ? (
                <span className="seasons__score">
                  <Icon name="star" size={11} />
                  {score}
                </span>
              ) : (
                s.UserData?.Played && <Icon name="check" size={13} />
              )}
            </button>
          );
        })}
      </div>
      {!edges.end && (
        <button className="seasons__arrow seasons__arrow--next" onClick={() => page(1)} aria-label="Later seasons" tabIndex={-1}>
          <Icon name="chevronRight" size={20} />
        </button>
      )}
    </div>
  );
}
