import { useEffect, type RefObject } from "react";

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), iframe, video[controls], [tabindex]:not([tabindex="-1"])';

/** Open dialogs, the topmost last: only that one holds the Tab key. */
const open: HTMLElement[] = [];

const reachable = (root: HTMLElement) =>
  [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.tabIndex >= 0 && el.getClientRects().length > 0 && !el.closest("[inert]"));

/**
 * Keyboard focus for a dialog: it goes in when the dialog opens (to [data-autofocus] if there
 * is one, else the dialog itself), Tab stays inside, and it goes back to where it was after.
 * The element needs tabIndex={-1}.
 */
export function useDialogFocus(ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const before = document.activeElement as HTMLElement | null;
    open.push(root);
    if (!root.contains(document.activeElement)) (root.querySelector<HTMLElement>("[data-autofocus]") ?? root).focus({ preventScroll: true });

    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Tab" || open[open.length - 1] !== root) return;
      const items = reachable(root);
      if (!items.length) return e.preventDefault();
      const now = document.activeElement as HTMLElement | null;
      const [first, last] = [items[0], items[items.length - 1]];
      const outside = !now || !root.contains(now);
      if (outside || (e.shiftKey ? now === first || now === root : now === last)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      open.splice(open.indexOf(root), 1);
      // Not if something else has taken focus since (the page the dialog led to).
      const now = document.activeElement;
      if (before?.isConnected && before !== document.body && (!now || now === document.body || root.contains(now))) before.focus({ preventScroll: true });
    };
  }, [ref]);
}
