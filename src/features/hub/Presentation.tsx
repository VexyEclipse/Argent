import { createContext, useContext, useMemo, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { getItems } from "@/api/jellyfin";
import { Artwork } from "@/components/Artwork";
import { posterImage, plainImage } from "@/api/images";
import type { BaseItem } from "@/api/types";
import { libraryQuery } from "@/features/recommendations/data";

const LibraryArt = createContext(new Map<string, BaseItem>());
export function ArtProvider({ id, children, full }: { id: string; children: ReactNode; full: boolean }) {
  const { data } = useQuery({ ...libraryQuery(id), enabled: full });
  const items = useMemo(() => new Map(data?.map((i) => [i.Id, i])), [data]);
  return <LibraryArt.Provider value={items}>{children}</LibraryArt.Provider>;
}

export const useLibraryItems = () => useContext(LibraryArt);

// Queue and history only need metadata for their own titles.
export function useArtItems(ids: string[]) {
  const known = useLibraryItems();
  const missing = [...new Set(ids.filter(id => !known.has(id)))].sort();
  const { data } = useQuery({
    queryKey: ["hub", "art", missing],
    enabled: missing.length > 0,
    staleTime: 600_000,
    queryFn: async ({ signal }) => {
      const items: BaseItem[] = [];
      for (let i = 0; i < missing.length; i += 100) {
        const page = await getItems({ ids: missing.slice(i, i + 100), fields: ["Genres", "Studios"] }, signal);
        items.push(...page.Items);
      }
      return items;
    },
  });
  return useMemo(() => data ? new Map([...known, ...data.map(item => [item.Id, item] as const)]) : known, [known, data]);
}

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
