import { Link } from "react-router";
import type { BaseItem } from "@/api/types";
import { useAuth } from "@/auth/AuthProvider";
import { useVault } from "@/features/vault/store";
import { inventoryLabel } from "@/features/vault/inventory";
import { useQueue, reactions, reactKinds } from "./state";
export function TitleTools({ item }: { item: BaseItem }) {
  const q = useQueue();
  const id = useAuth().user!.Id;
  const responses = reactions.use();
  const entry = Object.values(useVault().entries).find((e) => e.id === item.Id && !e.missing);
  return (
    <section style={{ paddingInline: "var(--gutter)" }}>
      <div className="studio-actions">
        <Link className="chip" to={"/hub?id=" + (item.SeriesId ?? item.Id)}>
          Franchise
        </Link>
        <button className="chip" aria-pressed={!!q.list[item.Id]} onClick={() => (q.list[item.Id] ? q.remove(item.Id) : q.add(item))}>
          {q.list[item.Id] ? "Remove from queue" : "Add to queue"}
        </button>
        {q.ids.length > 0 && q.ids[0] !== item.Id && (
          <button className="chip" onClick={() => q.add(item, true)}>Play next</button>
        )}
        {q.ids.length > 0 && (
          <Link className="chip" to="/hub/queue">
            Queue · {q.ids.length}
          </Link>
        )}
        {item.Type !== "Episode" && (
          <select
            className="select select--compact"
            aria-label="Recommendation feedback"
            value={responses[item.Id]?.kind ?? ""}
            onChange={(event) => {
              const kind = reactKinds.find((k) => event.target.value === k);
              if (kind) reactions.set(id, item.Id, { kind, at: Date.now(), title: item.Name, genres: item.Genres ?? [] });
              else reactions.remove(id, item.Id);
            }}
          >
            <option value="">Recommendation feedback</option>
            {reactKinds.map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
        )}
      </div>
      {entry?.inventory && (
        <Link to="/hub/health" className="link-button">
          {inventoryLabel(entry)}
        </Link>
      )}
    </section>
  );
}
