import { useEffect, useState } from "react";
import { canIdentify } from "@/api/manage";
import { useLocation } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { setPlayed } from "@/api/jellyfin";
import type { BaseItem } from "@/api/types";
import { useAuth } from "@/auth/AuthProvider";
import { Button } from "@/components/Button";
import { Lingers } from "@/components/Lingers";
import { showToast } from "@/components/Toast";
import { ContextMenu } from "./ContextMenu";
import { AddToListDialog, DeleteDialog, MediaInfoDialog, RefreshDialog } from "./dialogs";
import { IdentifyDialog } from "./IdentifyDialog";
import { IdentifyQueuePanel } from "./IdentifyQueuePanel";
import { setIdentifyQueryClient } from "./identifyQueue";
import { ImageEditor } from "./ImageEditor";
import { MetadataEditor } from "./MetadataEditor";
import { SubtitleEditor } from "./SubtitleEditor";
import { VisibilityDialog } from "@/features/vault/VisibilityDialog";
import { EditionsDialog } from "@/features/details/EditionsDialog";
import { canRestrict } from "@/features/vault/access";
import { closeMenu, endSelection, openDialog, useManageState } from "./store";
import "./manage.css";

/** Bar shown while selecting several titles, with what can be done to all of them. */
function SelectionBar({ items }: { items: BaseItem[] }) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      endSelection();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const markAll = async (value: boolean) => {
    setBusy(true);
    let failed = 0;
    for (const i of items) await setPlayed(i.Id, value).catch(() => failed++);
    setBusy(false);
    qc.invalidateQueries();
    showToast(failed ? `Couldn't update ${failed} of ${items.length}` : `Marked ${items.length} ${value ? "watched" : "unwatched"}`);
    endSelection();
  };

  const none = items.length === 0;
  return (
    <div className="selbar" role="toolbar" aria-label="Selection">
      <span className="selbar__count">{none ? "Select titles" : `${items.length} selected`}</span>
      <div className="selbar__actions">
        <Button variant="ghost" size="sm" icon="stack" disabled={none || busy} onClick={() => openDialog("collection", items)}>
          Collection
        </Button>
        <Button variant="ghost" size="sm" icon="list" disabled={none || busy} onClick={() => openDialog("playlist", items)}>
          Playlist
        </Button>
        <Button variant="ghost" size="sm" icon="check" disabled={none || busy} onClick={() => markAll(true)}>
          Watched
        </Button>
        <Button variant="ghost" size="sm" icon="eye" disabled={none || busy} onClick={() => markAll(false)}>
          Unwatched
        </Button>
        <Button variant="ghost" size="sm" icon="refresh" disabled={none || busy} onClick={() => openDialog("refresh", items)}>
          Refresh
        </Button>
        <Button
          variant="ghost"
          size="sm"
          icon="lock"
          disabled={!items.some(canRestrict) || busy}
          onClick={() => openDialog("visibility", items.filter(canRestrict))}
          title="Choose who can see these movies and shows"
        >
          Visibility
        </Button>
        <Button
          variant="ghost"
          size="sm"
          icon="search"
          disabled={!items.some(canIdentify) || busy}
          onClick={() => openDialog("identify", items.filter(canIdentify))}
          title="Find the right match for each, one after another; they're applied in the background"
        >
          Identify
        </Button>
        <Button variant="ghost" size="sm" icon="trash" className="selbar__danger" disabled={none || busy} onClick={() => openDialog("delete", items)}>
          Delete
        </Button>
      </div>
      <Button variant="icon" size="sm" icon="close" onClick={endSelection} aria-label="Stop selecting" title="Done (Esc)" />
    </div>
  );
}

/**
 * The right-click menu for everyone, and library management for administrators: its
 * dialogs and multi-select.
 */
export function ManageHost() {
  const { isAdmin } = useAuth();
  const { menu, dialog, selection } = useManageState();
  const location = useLocation();
  const qc = useQueryClient();

  // Identify jobs carry on in the background, and refresh what's on screen as they finish.
  useEffect(() => {
    if (isAdmin) setIdentifyQueryClient(qc);
  }, [isAdmin, qc]);

  // A new page closes the menu; selections don't carry across pages.
  useEffect(() => {
    closeMenu();
    endSelection();
  }, [location.pathname]);

  const actions = <Lingers when={menu}>{(menu) => <ContextMenu menu={menu} key={`${menu.item.Id}-${menu.x}-${menu.y}`} />}</Lingers>;
  // Playlists are everyone's to make; Jellyfin says who may delete one.
  if (!isAdmin)
    return (
      <>
        {actions}
        <Lingers when={dialog}>
          {({ kind, items }) => (
            <>
              {kind === "playlist" && <AddToListDialog items={items} kind="playlist" />}
              {kind === "delete" && items.every((i) => i.Type === "Playlist") && <DeleteDialog items={items} />}
            </>
          )}
        </Lingers>
      </>
    );
  return (
    <>
      {actions}
      {selection && <SelectionBar items={[...selection.values()]} />}
      <Lingers when={dialog}>
        {({ kind, items }) => (
          <>
            {kind === "delete" && <DeleteDialog items={items} />}
            {kind === "refresh" && <RefreshDialog items={items} />}
            {kind === "collection" && <AddToListDialog items={items} kind="collection" />}
            {kind === "playlist" && <AddToListDialog items={items} kind="playlist" />}
            {kind === "info" && <MediaInfoDialog item={items[0]} />}
            {kind === "metadata" && <MetadataEditor item={items[0]} />}
            {kind === "identify" && <IdentifyDialog items={items} />}
            {kind === "images" && <ImageEditor item={items[0]} />}
            {kind === "subtitles" && <SubtitleEditor item={items[0]} />}
            {kind === "visibility" && <VisibilityDialog items={items} />}
            {kind === "editions" && <EditionsDialog series={items[0]} />}
          </>
        )}
      </Lingers>
      <IdentifyQueuePanel />
    </>
  );
}
