import { createContext, useContext, useMemo, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Artwork } from "@/components/Artwork";
import { posterImage, plainImage } from "@/api/images";
import type { BaseItem } from "@/api/types";
import { libraryQuery } from "@/features/recommendations/data";

const LibraryArt = createContext(new Map<string, BaseItem>());
export function ArtProvider({ id, children }: { id: string; children: ReactNode }) {
  const { data } = useQuery(libraryQuery(id));
  const items = useMemo(() => new Map(data?.map((i) => [i.Id, i])), [data]);
  return <LibraryArt.Provider value={items}>{children}</LibraryArt.Provider>;
}

export const useLibraryItems = () => useContext(LibraryArt);

type ArtProps = { id?: string; name: string; url?: string; wide?: boolean; tag?: string; item?: BaseItem };
export function Art({ id, name, url, wide, tag, item }: ArtProps) {
  const items = useContext(LibraryArt);
  const local = (id && items.get(id)) || item;
  const image =
    (local && (wide ? plainImage(local, 1050) : posterImage(local, 360))) ||
    (url ? { url } : tag && id ? posterImage({ Id: id, Type: "Series", Name: name, ImageTags: { Primary: tag } }, 300) : null);
  const letters = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((s) => s[0])
    .join("")
    .toUpperCase();
  const shade = Array.from(name).reduce((sum, c) => sum + c.charCodeAt(0), 0) % 5;
  return (
    <span aria-hidden="true" className={"shelf-art shade-" + shade + (wide ? " wide" : "")}>
      <Artwork image={image} fallbackLabel={letters} />
    </span>
  );
}

export function Spotlight({ children, ...props }: ArtProps & { children: ReactNode }) {
  return (
    <section className="hub-spotlight">
      <Art {...props} wide />
      <div className="hub-spotlight-copy">{children}</div>
    </section>
  );
}
export function Meter({ value, total, label }: { value: number; total: number; label: string }) {
  return (
    <div className="shelf-meter" role="img" aria-label={label}>
      <span style={{ width: Math.min(100, total ? (100 * value) / total : 0) + "%" }} />
    </div>
  );
}
