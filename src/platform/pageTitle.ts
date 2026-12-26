import { useEffect } from "react";

/** Names the page in the browser's tab, its history and a screen reader ("Lost · Argent"). */
export function usePageTitle(title: string | undefined) {
  useEffect(() => {
    if (!title) return;
    document.title = `${title} · Argent`;
    return () => {
      document.title = "Argent";
    };
  }, [title]);
}
