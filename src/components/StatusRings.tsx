import { useState } from "react";
import { shortDow } from "../lib/status3";
import { arc, fillOf, PARTS, weekRings, type DayParts, type DayPartsResponse, type Fill } from "../lib/rings";
import type { OverviewResponse } from "../lib/types";

const PART_LABEL = { morning: "Morning", afternoon: "Afternoon", evening: "Evening" } as const;

function DayRing({ fills }: { fills: Fill[] }) {
  return (
    <svg viewBox="-50 -50 100 100" aria-hidden="true">
      {fills.map((f, i) => (
        <path key={i} d={arc(38, i / 3 + 0.022, (i + 1) / 3 - 0.022)} className={`ring-part ring-part--${f}`} pathLength={1} />
      ))}
    </svg>
  );
}

function words(d: DayParts): string {
  const said = PARTS.filter((p) => d.parts[p].length)
    .map((p) => `${PART_LABEL[p]}: ${d.parts[p].map((w) => w.name + (w.done ? "" : " (not finished)")).join(", ")}`);
  return said.join(" · ") || "Nothing logged";
}

/** STATUS-RINGS: the week as three rings, then each day as a ring in three
 * parts: morning, afternoon, evening. Tap a day to read what it was. */
export default function StatusRings({ parts, goals, today, compact = false }: {
  /** The plan grid is under it, and the page must not scroll. */
  compact?: boolean;
  parts: DayPartsResponse | null; goals: OverviewResponse["goals"] | null | undefined; today: string;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const rings = weekRings(parts, goals);
  const day = parts?.available ? parts.days.find((d) => d.date === open) ?? null : null;
  return (
    <section className={`rings${compact ? " rings--compact" : ""}`} data-testid="status-rings" aria-label="Last 7 days">
      <div className="rings-week">
        <svg viewBox="-100 -100 200 200" className="rings-big" role="img"
             aria-label={rings.map((r) => `${r.label} ${r.days ?? "unknown"} of 7 days`).join(", ")}>
          {rings.map((r, i) => {
            const rad = 86 - i * 25;
            return (
              <g key={r.key} className={`ring ring--${r.key}`}>
                <circle r={rad} className="ring-track" />
                {!!r.days && (r.days >= 7
                  ? <circle r={rad} className="ring-fill" pathLength={1} transform="rotate(-90)" />
                  : <path d={arc(rad, 0, r.days / 7)} className="ring-fill" pathLength={1} />)}
              </g>
            );
          })}
        </svg>
        <ul className="rings-key">
          {rings.map((r) => (
            <li key={r.key} className={`ring--${r.key}`} data-testid={`ring-${r.key}`}>
              <span className="ring-dot" aria-hidden="true" />
              <span className="ring-name">{r.label}</span>
              <span className="ring-val">{r.days == null ? "Couldn't read" : <><b>{r.days}</b> of 7 days {r.what}</>}</span>
            </li>
          ))}
        </ul>
      </div>
      {parts?.available ? (
        <div className="rings-side">
          <div className="rings-days">
            {parts.days.map((d) => (
              <button key={d.date} type="button" className={`ring-day${d.date === today ? " ring-day--today" : ""}`}
                      data-testid={`ring-day-${d.date}`} aria-pressed={open === d.date}
                      aria-label={`${shortDow(d.date)}. ${words(d)}`}
                      onClick={() => setOpen((o) => (o === d.date ? null : d.date))}>
                <DayRing fills={PARTS.map((p) => fillOf(d.parts[p]))} />
                <span>{d.date === today ? "Today" : shortDow(d.date)}</span>
              </button>
            ))}
          </div>
          {(day || !compact) && <p className="rings-note" data-testid="rings-note">
            {day ? <><b>{shortDow(day.date)}</b> {words(day)}</>
              : "Clockwise from the top: morning, afternoon, evening. Tap a day to see what you did."}
          </p>}
        </div>
      ) : parts && <p className="rings-note" data-testid="rings-unreadable">{parts.reason}</p>}
    </section>
  );
}
