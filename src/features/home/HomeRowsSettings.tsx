import { useRef, useState } from "react";
import { useLibraryGroups } from "@/api/libraries";
import { useAuth } from "@/auth/AuthProvider";
import { Button } from "@/components/Button";
import { Icon } from "@/components/Icon";
import { useReorder } from "@/components/useReorder";
import { ManageShelves } from "@/features/search/Shelves";
import { SettingsSection } from "@/features/profile/SettingsLayout";
import { savedSections } from "@/features/recommendations/useRecommendations";
import { HOME_ROWS, type HomeRowId } from "./rowOrder";
import { useHomeRows } from "./useHomeRows";
import "./homeRows.css";

/** Settings → Home: which rows it shows, and their order. */
export function HomeRowsSettings() {
  const { user } = useAuth();
  const rows = useHomeRows();
  const hasAnime = useLibraryGroups().anime.length > 0;
  // What the rows that change with your viewing are about at the moment.
  const [sections] = useState(() => savedSections(user?.Id ?? ""));
  const [said, setSaid] = useState("");
  const listRef = useRef<HTMLOListElement>(null);
  const info = (id: HomeRowId) => {
    const row = HOME_ROWS.find((r) => r.id === id)!;
    const now = id.startsWith("personal-") ? sections[Number(id.slice(-1)) - 1] : undefined;
    return { label: row.label, hint: now ? `Now: ${now}` : row.hint };
  };
  const {
    order: listed,
    dragged,
    move,
    grip,
  } = useReorder(
    rows.order.filter((id) => id !== "anime" || hasAnime),
    listRef,
    (order, id, index) => {
      rows.setOrder(order);
      setSaid(`${info(id).label} is now row ${index + 1} of ${order.length}`);
    },
  );

  return (
    <SettingsSection id="home" icon="home" title="Home" desc="Saved to your account. Rows with nothing in them stay off Home until there's something to show.">
      <ol className="home-rows" ref={listRef}>
        {listed.map((id, i) => {
          const { label, hint } = info(id);
          const shown = rows.isShown(id);
          return (
            <li key={id} data-row={id} className={`home-rows__row ${dragged === id ? "is-dragged" : ""} ${shown ? "" : "is-hidden"}`}>
              <span className="home-rows__grip" aria-hidden="true" title="Drag to move" {...grip(id)}>
                <Icon name="grip" size={18} />
              </span>
              <div className="setting__text">
                <span className="setting__label">{label}</span>
                <span className="setting__hint">{hint}</span>
              </div>
              <div className="home-rows__controls">
                <Button
                  variant="icon"
                  size="sm"
                  icon="arrowUp"
                  data-dir={-1}
                  disabled={i === 0}
                  onClick={() => move(id, -1)}
                  aria-label={`Move ${label} up`}
                  title="Move up"
                />
                <Button
                  variant="icon"
                  size="sm"
                  icon="arrowDown"
                  data-dir={1}
                  disabled={i === listed.length - 1}
                  onClick={() => move(id, 1)}
                  aria-label={`Move ${label} down`}
                  title="Move down"
                />
                <button className="switch" role="switch" aria-checked={shown} aria-label={`Show ${label}`} onClick={() => rows.setShown(id, !shown)} />
              </div>
            </li>
          );
        })}
      </ol>
      {!rows.usual && (
        <div className="setting">
          <div className="setting__text">
            <span className="setting__label">Usual layout</span>
            <span className="setting__hint">Shows every row again, in Argent's own order</span>
          </div>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              rows.reset();
              setSaid("Every row is back in its usual place");
            }}
          >
            Reset
          </Button>
        </div>
      )}
      <span className="sr-only" role="status">
        {said}
      </span>
      <ManageShelves />
    </SettingsSection>
  );
}
