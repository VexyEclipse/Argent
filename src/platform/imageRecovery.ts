/**
 * Jellyfin lets browsers keep a picture for a year, and says the same about the error it
 * sends when the file can't be found. One drive that was unplugged for a minute would
 * leave its artwork blank long after it's back. So the first time a picture fails, ask
 * the server again past the browser's cache, which also replaces the stored error.
 */

const tried = new Set<string>();

/** Pictures from the Jellyfin server, not posters from elsewhere. */
export function isServerImage(url: string): boolean {
  return /^https?:\/\/[^?#]*\/(?:Items|Users)\/[^/?#]+\/Images\//.test(url);
}

async function recover(img: HTMLImageElement, url: string): Promise<void> {
  const ok = await fetch(url, { cache: "reload" }).then(
    // Read to the end, so the browser finishes storing it.
    async (res) => res.ok && (await res.blob()).size > 0,
    () => false,
  );
  // It went on to show something else while we asked.
  if (img.src !== url) return;
  if (ok) img.src = url;
  // Still missing: let the component show its placeholder.
  else img.dispatchEvent(new Event("error"));
}

/** Listens ahead of the components, which hear about a failure only if the retry fails too. */
export function installImageRecovery(): void {
  window.addEventListener(
    "error",
    (e) => {
      const img = e.target;
      if (!(img instanceof HTMLImageElement) || !isServerImage(img.src) || tried.has(img.src)) return;
      tried.add(img.src);
      e.stopImmediatePropagation();
      void recover(img, img.src);
    },
    true,
  );
}
