import { getItems } from "@/api/jellyfin";

// For explicit track filters only. Keep the compact language sets, never entire video sources.
type Track = { Type: string; Language?: string };
export async function collectTracks(signal?: AbortSignal) {
  const tracks = new Map<string, Track[]>();
  let last = "";
  for (let startIndex = 0; ; ) {
    signal?.throwIfAborted();
    const page = await getItems(
      {
        includeItemTypes: ["Episode", "Movie"],
        recursive: true,
        fields: ["MediaStreams"],
        isMissing: false,
        enableImages: false,
        enableUserData: false,
        enableTotalRecordCount: true,
        startIndex,
        limit: 500,
      },
      signal,
    );
    if (!page.Items.length) break;
    if (last === page.Items[0].Id) throw new Error("Track scan did not advance");
    last = page.Items[0].Id;
    for (const i of page.Items) {
      const key = i.SeriesId || i.Id;
      const list = tracks.get(key) ?? [];
      for (const { Type, Language } of i.MediaStreams ?? [])
        if ((Type === "Audio" || Type === "Subtitle") && !list.some((t) => t.Type === Type && t.Language === Language)) list.push({ Type, Language });
      tracks.set(key, list);
    }
    startIndex += page.Items.length;
    if (page.TotalRecordCount ? startIndex >= page.TotalRecordCount : page.Items.length < 500) break;
  }
  return tracks;
}
