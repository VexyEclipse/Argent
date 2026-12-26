import { useEffect, useRef, useState, type PointerEvent, type RefObject } from "react";

/** How near the edge of the window a dragged row starts scrolling the page. */
const EDGE = 90;

/** `list` with one entry moved to a new place. The same list when that changes nothing. */
export function moveTo<T>(list: T[], id: T, index: number): T[] {
  const from = list.indexOf(id);
  const to = Math.max(0, Math.min(list.length - 1, index));
  if (from < 0 || from === to) return list;
  const next = list.filter((x) => x !== id);
  next.splice(to, 0, id);
  return next;
}

/**
 * A list put in order by dragging a row's grip, or with its up and down buttons (keyboard,
 * remote). Each row carries data-row={id}, and its buttons data-dir={-1 | 1}. `onMove` gets
 * the new order once, when the row is let go.
 */
export function useReorder<T extends string>(ids: T[], list: RefObject<HTMLElement | null>, onMove: (order: T[], id: T, index: number) => void) {
  const [drag, setDrag] = useState<{ id: T; order: T[] } | null>(null);
  const focusAfterMove = useRef<{ id: T; dir: -1 | 1 } | null>(null);
  const order = drag?.order ?? ids;

  const place = (next: T[], id: T) => {
    if (next.join() !== ids.join()) onMove(next, id, next.indexOf(id));
  };

  // Keep focus on the button that was pressed as its row moves.
  const key = order.join();
  useEffect(() => {
    const f = focusAfterMove.current;
    if (!f) return;
    focusAfterMove.current = null;
    const row = [...(list.current?.querySelectorAll<HTMLElement>("[data-row]") ?? [])].find((el) => el.dataset.row === f.id);
    const button = (dir: number) => row?.querySelector<HTMLButtonElement>(`[data-dir="${dir}"]`);
    const same = button(f.dir);
    (same && !same.disabled ? same : button(-f.dir))?.focus();
  }, [key, list]);

  const drop = (keep: boolean) => {
    if (!drag) return;
    if (keep) place(drag.order, drag.id);
    setDrag(null);
  };

  return {
    /** The order to show: as it will be, while a row is dragged. */
    order,
    dragged: drag?.id,
    move: (id: T, dir: -1 | 1) => {
      focusAfterMove.current = { id, dir };
      place(moveTo(ids, id, ids.indexOf(id) + dir), id);
    },
    /** For the row's grip. */
    grip: (id: T) => ({
      onPointerDown: (e: PointerEvent) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        setDrag({ id, order: ids });
      },
      onPointerMove: (e: PointerEvent) => {
        if (drag?.id !== id) return;
        if (e.clientY < EDGE) window.scrollBy({ top: -14, behavior: "instant" });
        else if (e.clientY > window.innerHeight - EDGE) window.scrollBy({ top: 14, behavior: "instant" });
        // Its new place: after every other row whose middle is above the pointer.
        const above = [...(list.current?.querySelectorAll<HTMLElement>("[data-row]") ?? [])].filter((el) => {
          const r = el.getBoundingClientRect();
          return el.dataset.row !== id && r.top + r.height / 2 < e.clientY;
        });
        const next = moveTo(drag.order, id, above.length);
        if (next !== drag.order) setDrag({ id, order: next });
      },
      onPointerUp: () => drop(true),
      onPointerCancel: () => drop(false),
    }),
  };
}
