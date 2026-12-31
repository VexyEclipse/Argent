import { useState, type CSSProperties } from "react";
import { useNearby } from "./useNearby";
import { blurHashToDataUrl } from "./blurhash";
import type { ImageRef } from "@/api/images";

interface Props {
  image: ImageRef | null;
  alt?: string;
  className?: string;
  fallbackLabel?: string;
  eager?: boolean;
  style?: CSSProperties;
}

// Pictures already shown this session. The browser still has them, so the next card or
// page that uses one shows it at once instead of fading it in again.
const shown = new Set<string>();
const MAX_SHOWN = 6000;

/**
 * Artwork with a BlurHash placeholder that cross-fades to the real image once loaded.
 * Missing artwork shows a typographic placeholder instead of a broken image.
 */
export function Artwork({ image, alt = "", className = "", fallbackLabel, eager, style }: Props) {
  // Loading state belongs to one picture: a card that switches to another (the copy of an
  // episode that's in the library, a new still) starts over rather than staying blank.
  const url = image?.url;
  const fresh = () => {
    const seen = Boolean(url && shown.has(url));
    return { url, loaded: seen, failed: false, instant: seen };
  };
  const [status, setStatus] = useState(fresh);
  if (status.url !== url) setStatus(fresh());
  const loaded = status.url === url && status.loaded;
  const failed = status.url === url && status.failed;
  const { ref, near } = useNearby<HTMLDivElement>(!!image?.blurHash && !eager && !loaded && !failed);
  const placeholder = !loaded && (eager || near) ? blurHashToDataUrl(image?.blurHash) : undefined;

  if (!image || failed) {
    return (
      <div className={`artwork artwork--empty ${className}`} style={style} role={alt ? "img" : undefined} aria-label={alt || undefined}>
        {fallbackLabel && <span className="artwork__label">{fallbackLabel}</span>}
      </div>
    );
  }

  return (
    <div
      ref={ref}
      className={`artwork ${loaded ? "is-loaded" : ""} ${status.instant ? "is-instant" : ""} ${className}`}
      style={{ ...style, backgroundImage: placeholder ? `url("${placeholder}")` : undefined }}
    >
      <img
        src={image.url}
        alt={alt}
        loading={eager ? "eager" : "lazy"}
        decoding="async"
        draggable={false}
        onLoad={() => {
          if (shown.size >= MAX_SHOWN) shown.clear();
          shown.add(image.url);
          setStatus((s) => (s.url === url ? { ...s, loaded: true } : s));
        }}
        onError={() => setStatus((s) => (s.url === url ? { ...s, failed: true } : s))}
      />
    </div>
  );
}
