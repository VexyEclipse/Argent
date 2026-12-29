import { useMemo, useState, type ComponentType } from "react";
import { Link } from "react-router";
import { useAuth } from "@/auth/AuthProvider";
import type { IndexEntry } from "@/api/libraryIndex";
import { useComingUp, type ComingUpCard } from "@/features/upcoming/useComingUp";
import { useAllReminders } from "@/features/upcoming/reminders";
import { RequestTitle } from "@/features/requests/RequestTitle";
import { plans, families, links } from "./state";
import { matches } from "./catalogue";
import { dayKey, localDay, calendarDays } from "./dates";
import { Art } from "./Presentation";
import type { MatchProps } from "./Hub";

type Event = { key: string; title: string; subtitle: string; day?: string; id?: string; card?: ComingUpCard; plan?: ReturnType<typeof plans.read>[string] };
const dateFor = (key: string) => new Date(key + "T12:00:00");
const fullDate = (key: string) => dateFor(key).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "long", year: "numeric" });

export function Calendar({ index, Match }: { index: IndexEntry[]; Match: ComponentType<MatchProps> }) {
  const id = useAuth().user!.Id;
  const { cards, pending, failed, retry } = useComingUp(true, true);
  const saved = plans.use(),
    all = families.use(),
    owned = links.use(),
    reminders = useAllReminders();
  const lookup = useMemo(() => matches(index, owned), [index, owned]);
  const [cursor, setCursor] = useState(() => new Date());
  const [selected, select] = useState("");
  const today = dayKey(new Date());
  const month = dayKey(cursor).slice(0, 7);
  const days = calendarDays(cursor);
  const events = useMemo(() => {
    const dated = new Map(Object.entries(saved));
    for (const f of Object.values(all))
      for (const p of f.parts) if (p.entry && p.date && !dated.has(p.entry.key)) dated.set(p.entry.key, { entry: p.entry, state: f.name, date: p.date });
    const list: Event[] = cards.map((card) => ({
      key: card.key,
      id: card.item.SeriesId || card.item.Id,
      day: localDay(card.date),
      title: card.item.SeriesName ?? card.item.Name,
      subtitle: card.what,
      card,
    }));
    for (const [key, plan] of dated)
      list.push({ key, title: plan.entry.title, subtitle: plan.state, day: localDay(plan.date ?? plan.entry.date), id: lookup(plan.entry).id, plan });
    return list.sort((a, b) => (a.day ?? "9999").localeCompare(b.day ?? "9999") || a.title.localeCompare(b.title));
  }, [saved, all, lookup, cards]);
  const grouped = new Map<string, Event[]>();
  for (const e of events) if (e.day) grouped.set(e.day, [...(grouped.get(e.day) ?? []), e]);
  const current = events.filter((e) => e.day?.startsWith(month));
  const agenda = selected ? (grouped.get(selected) ?? []) : current;
  const other = events.filter((e) => !e.day);
  const outside = events.filter((e) => e.plan && e.day && !e.day.startsWith(month));
  const next = events.find((e) => e.day && e.day >= today);
  function navigate(day: Date, focus = false) {
    setCursor(day);
    select(focus ? dayKey(day) : "");
  }
  const poster = (e: Event) => <Art id={e.id} item={e.card?.item} name={e.title} url={e.plan?.entry.poster} />;
  function row(e: Event) {
    const { plan } = e;
    return (
      <article className="agenda-row hub-line" key={e.key}>
        {poster(e)}
        <div className="hub-grow">
          <small>
            {e.day ? fullDate(e.day) : "Date pending"}
            {e.id && reminders[e.id] ? " · Reminder on" : ""}
          </small>
          {e.id ? (
            <Link to={"/details/" + e.id}>
              <strong>{e.title}</strong>
            </Link>
          ) : (
            <strong>{e.title}</strong>
          )}
          <small>{e.subtitle}</small>
          {plan && !e.id && (lookup(plan.entry).uncertain ? <Match entry={plan.entry} index={index} /> : <RequestTitle entry={plan.entry} />)}
        </div>
        {e.id && plan && (
          <Link className="chip" to={"/play/" + e.id}>
            Play
          </Link>
        )}
        {e.day && !e.day.startsWith(month) && (
          <button className="chip" onClick={() => navigate(dateFor(e.day!), true)}>
            Show date
          </button>
        )}
        {plan && saved[e.key] && (
          <button className="chip" onClick={() => plans.remove(id, e.key)}>
            Unfollow
          </button>
        )}
      </article>
    );
  }
  return (
    <>
      <div className="studio-actions month-tools">
        <h2 aria-live="polite">{cursor.toLocaleDateString(undefined, { month: "long", year: "numeric" })}</h2>
        <button className="chip" aria-label="Previous month" onClick={() => navigate(new Date(cursor.getFullYear(), cursor.getMonth() - 1, 1))}>
          ‹
        </button>
        <button className="chip" onClick={() => navigate(new Date())}>
          Today
        </button>
        <button className="chip" aria-label="Next month" onClick={() => navigate(new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1))}>
          ›
        </button>
        {next?.day && (
          <button className="chip" onClick={() => navigate(dateFor(next.day!), true)}>
            Next release
          </button>
        )}
      </div>
      {failed && (
        <button className="chip" onClick={() => void retry()}>
          Schedule unavailable · Retry
        </button>
      )}
      <div className="month-layout">
        <div className="month-grid">
          {days.slice(0, 7).map((d) => (
            <span className="week-heading" key={d.getDay()}>
              {d.toLocaleDateString(undefined, { weekday: "short" })}
            </span>
          ))}
          {days.map((day) => {
            const key = dayKey(day),
              entries = grouped.get(key) ?? [],
              first = entries[0];
            return (
              <button
                key={key}
                className={"month-day" + (!key.startsWith(month) ? " outside" : "") + (first ? " scheduled" : "")}
                aria-current={key === today ? "date" : undefined}
                aria-pressed={key === selected}
                aria-label={[fullDate(key), ...entries.map((e) => e.title + " " + e.subtitle)].join(", ")}
                onClick={() => {
                  if (selected === key) select("");
                  else navigate(day, true);
                }}
              >
                {first && poster(first)}
                <span className="day-num">{day.getDate()}</span>
                {first && <span className="day-show">{first.title}</span>}
                {entries.length > 1 && <span className="day-more">+{entries.length - 1}</span>}
              </button>
            );
          })}
        </div>
        <section className="agenda">
          <div className="studio-actions">
            <h2>{selected ? fullDate(selected) : "This month · " + current.length}</h2>
            {selected && (
              <button className="chip" onClick={() => select("")}>
                All dates
              </button>
            )}
          </div>
          {agenda.map(row)}
          {!agenda.length && (
            <p role="status">{pending ? "Checking the schedule…" : selected ? "Nothing scheduled on this day." : "Nothing scheduled this month."}</p>
          )}
        </section>
      </div>
      {!!other.length && (
        <>
          <h2>Awaiting dates</h2>
          {other.map(row)}
        </>
      )}
      {!!outside.length && (
        <>
          <h2>Other franchise dates & saved releases</h2>
          {outside.map(row)}
        </>
      )}
      {!!Object.keys(reminders).length && (
        <>
          <h2>Reminders</h2>
          <div className="poster-grid">
            {Object.entries(reminders).map(([k, v]) => (
              <Link className="poster-link" key={k} to={"/details/" + k}>
                <Art id={k} name={v.name} />
                <strong>{v.name}</strong>
              </Link>
            ))}
          </div>
        </>
      )}
      {!events.length && !pending && (
        <Link className="chip" to="/hub/discover">
          Discover a title to follow
        </Link>
      )}
    </>
  );
}
