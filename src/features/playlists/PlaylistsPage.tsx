import { useState } from "react";
import { useNavigate } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { plainError } from "@/api/errors";
import { createPlaylist, getPlaylists } from "@/api/manage";
import { Button } from "@/components/Button";
import { CardSkeleton, MediaCard } from "@/components/MediaCard";
import { EmptyState, ErrorState } from "@/components/States";
import { showToast } from "@/components/Toast";
import { usePageTitle } from "@/platform/pageTitle";
import "./playlists.css";

export default function PlaylistsPage() {
  usePageTitle("Playlists");
  const lists = useQuery({ queryKey: ["playlists"], queryFn: () => getPlaylists().then((r) => r.Items), staleTime: 30_000 });
  const [naming, setNaming] = useState(false);
  const count = lists.data?.length ?? 0;

  return (
    <div className="page playlists">
      <header className="page-header">
        <div>
          <h1 className="page-title">Playlists</h1>
          {count > 0 && <p className="browse__count">{count === 1 ? "1 playlist" : `${count} playlists`}</p>}
        </div>
        {naming ? (
          <NewPlaylist onClose={() => setNaming(false)} />
        ) : (
          <Button variant="secondary" icon="plus" onClick={() => setNaming(true)}>
            New playlist
          </Button>
        )}
      </header>

      {lists.isPending ? (
        <div className="grid playlists__grid">
          {Array.from({ length: 6 }, (_, i) => (
            <CardSkeleton key={i} />
          ))}
        </div>
      ) : lists.isError ? (
        <ErrorState error={lists.error} title="Couldn't load your playlists" onRetry={() => lists.refetch()} />
      ) : count ? (
        <div className="grid playlists__grid">
          {lists.data.map((list) => (
            <MediaCard
              key={list.Id}
              item={list}
              subtitle={list.ChildCount == null ? "Playlist" : list.ChildCount ? `${list.ChildCount} ${list.ChildCount === 1 ? "title" : "titles"}` : "Empty · Add titles"}
              noPlay={list.ChildCount === 0}
              noPreview
            />
          ))}
        </div>
      ) : (
        <EmptyState
          title="No playlists yet"
          body="A playlist plays movies and episodes one after another, in the order you choose. Open any title's menu and pick Add to playlist."
        />
      )}
    </div>
  );
}

function NewPlaylist({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);

  const create = async () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    setBusy(true);
    try {
      const { Id } = await createPlaylist(trimmed, []);
      qc.invalidateQueries({ queryKey: ["playlists"] });
      qc.invalidateQueries({ queryKey: ["manage", "playlist"] });
      navigate(`/details/${Id}`);
    } catch (e) {
      showToast(`Couldn't make the playlist. ${plainError(e)}`);
      setBusy(false);
    }
  };

  return (
    <form
      className="playlists__new"
      onSubmit={(e) => {
        e.preventDefault();
        void create();
      }}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }}
    >
      <input
        className="input"
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="Playlist name"
        aria-label="Playlist name"
        maxLength={120}
        autoFocus
      />
      <Button type="submit" variant="primary" disabled={!name.trim() || busy}>
        {busy ? "Creating…" : "Create"}
      </Button>
      <Button variant="ghost" onClick={onClose} disabled={busy}>
        Cancel
      </Button>
    </form>
  );
}
