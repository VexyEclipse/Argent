import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { plainError } from "@/api/errors";
import { episodeCode, formatRuntime, joinDots, progressOf, yearOf } from "@/api/format";
import { landscapeImage, posterImage } from "@/api/images";
import { canEditPlaylist, entryId, getPlaylistItems, movePlaylistItem, removeFromPlaylist, renamePlaylist } from "@/api/playlists";
import type { BaseItem } from "@/api/types";
import { Artwork } from "@/components/Artwork";
import { Button } from "@/components/Button";
import { Icon } from "@/components/Icon";
import { EmptyState, ErrorState, Spinner } from "@/components/States";
import { showToast } from "@/components/Toast";
import { useReorder } from "@/components/useReorder";
import { openDialog, openMenu } from "@/features/manage/store";
import { mixed, playable, playlistTarget, rowKeys } from "./logic";
import "./playlists.css";

/** A playlist: what's in it, in order, and playing through it. */
export function PlaylistDetails({ item }: { item: BaseItem }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const items = useQuery({ queryKey: ["playlist", item.Id], queryFn: () => getPlaylistItems(item.Id), staleTime: 30_000 });
  const mayEdit = useQuery({ queryKey: ["playlist", item.Id, "edit"], queryFn: () => canEditPlaylist(item.Id), staleTime: 10 * 60_000 }).data === true;
  const [editing, setEditing] = useState(false);
  const [said, setSaid] = useState("");
  const listRef = useRef<HTMLOListElement>(null);

  const data = useMemo(() => items.data ?? [], [items.data]);
  const keys = useMemo(() => rowKeys(data.map(entryId)), [data]);
  const byKey = useMemo(() => new Map(keys.map((key, i) => [key, data[i]])), [keys, data]);
  const ready = playable(data);
  const target = playlistTarget(data);
  const total = ready.reduce((sum, i) => sum + (i.RunTimeTicks ?? 0), 0);
  const watched = ready.filter((i) => i.UserData?.Played).length;
  const art = posterImage(item, 440);

  // One change at a time, in the order they were made: each says where a row goes among the others.
  const saving = useRef<Promise<unknown>>(Promise.resolve());
  const change = (list: BaseItem[], row: BaseItem, run: () => Promise<unknown>) => {
    // Jellyfin can't tell a title's two places in a list apart: see which one it changed.
    const twice = data.filter((r) => entryId(r) === entryId(row)).length > 1;
    qc.setQueryData<BaseItem[]>(["playlist", item.Id], list);
    saving.current = saving.current.then(run).then(
      () => Promise.all([qc.invalidateQueries({ queryKey: ["playlists"] }), twice && items.refetch()]),
      (e) => {
        showToast(`Couldn't change the playlist. ${plainError(e)}`);
        return items.refetch();
      },
    );
  };

  const { order, dragged, move, grip } = useReorder(keys, listRef, (next, key, index) => {
    const row = byKey.get(key)!;
    change(
      next.map((k) => byKey.get(k)!),
      row,
      () => movePlaylistItem(item.Id, entryId(row), index),
    );
    setSaid(`${row.Name} is now number ${index + 1}`);
  });
  const remove = (key: string) => {
    const row = byKey.get(key)!;
    change(
      keys.filter((k) => k !== key).map((k) => byKey.get(k)!),
      row,
      () => removeFromPlaylist(item.Id, [entryId(row)]),
    );
    setSaid(`${row.Name} was taken out`);
  };

  // `at`: which row, for a title that's in the list twice.
  const play = (id: string, at: number, seed?: number) => navigate(`/play/${id}?list=${item.Id}&at=${at}${seed === undefined ? "" : `&mix=${seed}&start=0`}`);
  const shuffle = () => {
    const seed = Math.floor(Math.random() * 1e9);
    const first = mixed(ready, seed)[0];
    if (first) play(first.Id, 0, seed);
  };

  return (
    <div className="page playlist">
      <header className="playlist__head">
        <span className="playlist__art">{art ? <Artwork image={art} alt="" eager /> : <Icon name="list" size={44} />}</span>
        <div className="playlist__intro">
          {editing ? <NameField key={item.Name} item={item} /> : <h1 className="page-title">{item.Name}</h1>}
          <p className="playlist__meta">
            {items.data &&
              joinDots([
                data.length === 1 ? "1 title" : `${data.length} titles`,
                formatRuntime(total),
                watched > 0 && (watched === ready.length ? "All watched" : `${watched} watched`),
              ])}
          </p>
          <div className="playlist__actions">
            {target && (
              <Button variant="primary" icon="play" onClick={() => play(target.item.Id, target.at)} data-autofocus>
                {target.label}
              </Button>
            )}
            {ready.length > 1 && (
              <Button variant="secondary" icon="shuffle" onClick={shuffle}>
                Shuffle
              </Button>
            )}
            {mayEdit && (
              <Button variant="secondary" icon={editing ? "check" : "pencil"} onClick={() => setEditing((on) => !on)} aria-pressed={editing}>
                {editing ? "Done" : "Edit"}
              </Button>
            )}
            {editing && (
              <Button variant="ghost" icon="trash" onClick={() => openDialog("delete", [item])}>
                Delete playlist
              </Button>
            )}
          </div>
        </div>
      </header>

      {items.isPending ? (
        <Spinner />
      ) : items.isError ? (
        <ErrorState error={items.error} title="Couldn't load this playlist" onRetry={() => items.refetch()} />
      ) : !data.length ? (
        <EmptyState
          title="This playlist is empty"
          body="Open the menu on a movie, series or episode and choose Add to playlist. A series adds all its episodes."
          action={mayEdit && <Link className="btn btn--secondary btn--md" to="/search">Find titles to add</Link>}
        />
      ) : (
        <ol className={`playlist__list ${editing ? "is-editing" : ""}`} ref={listRef} data-nav-list>
          {order.map((key, i) => (
            <PlaylistRow
              key={key}
              row={byKey.get(key)!}
              rowKey={key}
              number={i + 1}
              dragged={dragged === key}
              onPlay={(id) => play(id, ready.indexOf(byKey.get(key)!))}
              onRemove={mayEdit ? () => remove(key) : undefined}
              edit={editing ? { grip: grip(key), first: i === 0, last: i === order.length - 1, move: (dir) => move(key, dir) } : undefined}
            />
          ))}
        </ol>
      )}
      <span className="sr-only" role="status">
        {said}
      </span>
    </div>
  );
}

/** The playlist's name, saved when you leave the field, press Enter or press Done. */
function NameField({ item }: { item: BaseItem }) {
  const qc = useQueryClient();
  const [name, setName] = useState(item.Name);
  const sent = useRef(item.Name);
  const save = async () => {
    const next = name.trim();
    if (!next) return setName(item.Name);
    if (next === sent.current) return;
    sent.current = next;
    try {
      await renamePlaylist(item.Id, next);
      qc.setQueryData<BaseItem>(["item", item.Id], (old) => old && { ...old, Name: next });
      qc.invalidateQueries({ queryKey: ["playlists"] });
      qc.invalidateQueries({ queryKey: ["manage", "playlist"] });
    } catch (e) {
      showToast(`Couldn't rename it. ${plainError(e)}`);
      sent.current = item.Name;
      setName(item.Name);
    }
  };
  // A phone can keep the keyboard on the field when Done is tapped, so it goes without being left.
  const latest = useRef(save);
  useEffect(() => {
    latest.current = save;
  });
  useEffect(() => () => void latest.current(), []);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <input
        className="input playlist__name"
        value={name}
        onChange={(e) => setName(e.target.value)}
        onBlur={() => void save()}
        aria-label="Playlist name"
        maxLength={120}
      />
    </form>
  );
}

interface RowEdit {
  grip: ReturnType<ReturnType<typeof useReorder>["grip"]>;
  first: boolean;
  last: boolean;
  move: (dir: -1 | 1) => void;
}

function PlaylistRow({
  row,
  rowKey,
  number,
  dragged,
  edit,
  onPlay,
  onRemove,
}: {
  row: BaseItem;
  rowKey: string;
  number: number;
  dragged: boolean;
  edit?: RowEdit;
  onPlay: (id: string) => void;
  onRemove?: () => void;
}) {
  const progress = progressOf(row);
  const there = playable([row]).length > 0;
  const menu = (at: { x: number; y: number }, fromButton: boolean) =>
    openMenu(row, at, fromButton, [
      ...(there ? [{ id: "play-here", label: "Play the playlist from here", icon: "list" as const, run: () => onPlay(row.Id) }] : []),
      ...(onRemove ? [{ id: "playlist-remove", label: "Remove from this playlist", icon: "close" as const, run: onRemove }] : []),
    ]);

  return (
    <li
      data-row={rowKey}
      data-nav-item
      className={`playlist__row ${dragged ? "is-dragged" : ""}`}
      onContextMenu={(e) => {
        e.preventDefault();
        menu({ x: e.clientX, y: e.clientY }, false);
      }}
    >
      {edit ? (
        <span className="home-rows__grip" aria-hidden="true" title="Drag to move" {...edit.grip}>
          <Icon name="grip" size={18} />
        </span>
      ) : (
        <span className="playlist__number">{number}</span>
      )}
      <button className="playlist__thumb" onClick={() => onPlay(row.Id)} disabled={!there} aria-label={`Play ${row.Name}`} data-nav-entry>
        <Artwork image={landscapeImage(row, 320)} alt="" fallbackLabel={row.Name} />
        {there && (
          <span className="playlist__play">
            <Icon name="play" size={18} />
          </span>
        )}
        {progress > 0 && progress < 100 && (
          <span className="card__progress">
            <span style={{ width: `${progress}%` }} />
          </span>
        )}
      </button>
      <div className="playlist__text">
        <Link to={`/details/${row.Id}`} className="playlist__title">
          {row.Name}
        </Link>
        <span className="playlist__sub">{row.Type === "Episode" ? joinDots([row.SeriesName, episodeCode(row)]) : yearOf(row)}</span>
      </div>
      <span className="playlist__side">
        {row.UserData?.Played && <Icon name="check" size={16} title="Watched" />}
        <span className="playlist__time">{formatRuntime(row.RunTimeTicks)}</span>
      </span>
      {edit ? (
        <span className="playlist__controls">
          <Button
            variant="icon"
            size="sm"
            icon="arrowUp"
            data-dir={-1}
            disabled={edit.first}
            onClick={() => edit.move(-1)}
            aria-label={`Move ${row.Name} up`}
            title="Move up"
          />
          <Button
            variant="icon"
            size="sm"
            icon="arrowDown"
            data-dir={1}
            disabled={edit.last}
            onClick={() => edit.move(1)}
            aria-label={`Move ${row.Name} down`}
            title="Move down"
          />
          <Button variant="icon" size="sm" icon="close" onClick={onRemove} aria-label={`Remove ${row.Name} from the playlist`} title="Remove" />
        </span>
      ) : (
        <button
          className="playlist__more"
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            menu({ x: r.right, y: r.bottom }, true);
          }}
          aria-label={`More actions for ${row.Name}`}
          aria-haspopup="menu"
          title="More"
        >
          <Icon name="more" size={18} />
        </button>
      )}
    </li>
  );
}
