import { useEffect } from "react";
import { useNavigate } from "react-router";

/** Typing goes to the field, not to a shortcut. */
const isField = (el: Element | null) =>
  el instanceof HTMLElement &&
  (el.isContentEditable ||
    el.tagName === "TEXTAREA" ||
    el.tagName === "SELECT" ||
    (el.tagName === "INPUT" && !/^(checkbox|radio|range|button)$/.test((el as HTMLInputElement).type)));

/** Whether a key press asks for search: "/" anywhere but in a text field, or Ctrl+K (⌘K). */
export function asksForSearch(e: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">, typing: boolean): boolean {
  const command = e.ctrlKey || e.metaKey;
  if (e.altKey) return false;
  if (command) return !e.shiftKey && e.key.toLowerCase() === "k";
  return e.key === "/" && !typing;
}

/** "/" or Ctrl+K opens Search from any page inside the shell. On Search itself it goes back to the box. */
export function useSearchShortcut() {
  const navigate = useNavigate();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || !asksForSearch(e, isField(document.activeElement))) return;
      // A dialog or menu that's open has the keyboard.
      if (document.querySelector("[data-nav-trap], [data-own-keys], [aria-modal='true']")) return;
      e.preventDefault();
      const box = document.querySelector<HTMLInputElement>("[data-search-box]");
      if (!box) return void navigate("/search");
      window.scrollTo({ top: 0, behavior: "instant" });
      box.focus();
      box.select();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [navigate]);
}
