import { useEffect, useState } from "react";
import { fetchWeekProgram } from "../lib/api";
import { longDay, shortDay, type PlanItem, type PlanStart, type WeekProgram } from "../lib/week-program";

/** WEEK-PROGRAM: what today is, with a Start button, and the week under it.
 * Suggestions: every session below stays startable, and nothing here nags. */
export default function WeekPlanCard({ canStart, onStart }: {
  /** Can this be started from here? (its session is in the library) */
  canStart: (s: PlanStart) => boolean;
  onStart: (s: PlanStart) => void;
}) {
  const [week, setWeek] = useState<WeekProgram | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let live = true;
    void fetchWeekProgram().then((w) => { if (live) setWeek(w); });
    return () => { live = false; };
  }, []);

  // null = still loading, or a server that doesn't have the plan yet.
  if (!week) return null;
  if (!week.available) {
    return <p className="desc dim" data-testid="week-plan-off">{week.reason}</p>;
  }
  const today = week.days.find((d) => d.is_today);

  const row = (item: PlanItem, key: string, big: boolean) => (
    <li key={key} className={`wp-item${item.done ? " wp-item--done" : ""}`} data-testid={`wp-${item.kind}`}>
      <div className="wp-text">
        <span className="wp-title">{item.done ? "✓ " : ""}{item.title}</span>
        <span className="wp-sub">{[big ? item.slot : null, item.room, item.detail].filter(Boolean).join(" · ")}</span>
      </div>
      {!item.done && item.start && canStart(item.start) && (
        <button type="button" className={`btn${big ? " btn--primary" : ""}`}
                aria-label={`Start ${item.title}`} onClick={() => onStart(item.start!)}>
          Start
        </button>
      )}
    </li>
  );

  return (
    <section className="week-plan" data-testid="week-plan" aria-label="Your plan">
      <h2 className="section-title">{today ? "Today's plan" : "Your plan"}</h2>
      {!week.started && (
        <p className="desc" data-testid="wp-starts">Starts {longDay(week.starts_on)}. Here's the first week.</p>
      )}
      {week.light && <p className="desc">Lighter week. That's the order, not an option.</p>}
      {today && (today.items.length > 0
        ? <ul className="wp-list">{today.items.map((i, k) => row(i, `t${k}`, true))}</ul>
        : <p className="desc">Rest.</p>)}
      <button type="button" className="btn btn--ghost" aria-expanded={open} data-testid="wp-toggle"
              onClick={() => setOpen((o) => !o)}>
        {open ? "Hide the week" : week.started ? "See the week" : "See the first week"}
      </button>
      {open && (
        <div className="wp-week">
          {week.days.map((d) => (
            <div key={d.date} className={`wp-day${d.is_today ? " wp-day--today" : ""}`}>
              <div className="wp-day-name">{shortDay(d.date)}</div>
              <ul className="wp-list">{d.items.map((i, k) => row(i, `${d.date}${k}`, false))}</ul>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
