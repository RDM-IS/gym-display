import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

export interface ListRow {
  label: string;
  /** "0:48", or null for a step that waits for him. */
  dur: string | null;
  /** Small grey note after the label: "(1/3)", "L". */
  meta?: string | null;
  /** warmup | exercise | rest | cooldown: styles the row. */
  kind: string;
  className?: string;
  /** Set on the first row of a group. */
  section?: { title: string; kind: string } | null;
  /** Checks and tags at the right edge. */
  extra?: ReactNode;
}

/** ONE-SESSION-LAYOUT: every step of a session, with a marker that slides to
 * the current one. Shared by all session screens. */
export default function SessionList({ rows, index, collapsed, onToggleCollapsed }: {
  rows: ListRow[];
  index: number;
  /** Portrait: a one-line strip until expanded. */
  collapsed?: boolean;
  onToggleCollapsed?: () => void;
}) {
  const currentRef = useRef<HTMLDivElement | null>(null);
  const [mark, setMark] = useState<{ top: number; height: number } | null>(null);

  useEffect(() => {
    const el = currentRef.current;
    if (el && typeof el.scrollIntoView === "function") {
      el.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  }, [index, collapsed]);

  // The marker is one element that moves, so it can slide. Measured, because
  // section headings make the rows uneven; measured again when the list resizes.
  useLayoutEffect(() => {
    const el = currentRef.current;
    if (!el) return;
    const measure = () => setMark((m) =>
      m && m.top === el.offsetTop && m.height === el.offsetHeight ? m : { top: el.offsetTop, height: el.offsetHeight });
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [index, collapsed, rows.length]);

  if (collapsed) {
    return (
      <aside className="jmap jmap--collapsed" aria-label="Session journey">
        <button type="button" className="jmap-toggle" onClick={onToggleCollapsed} aria-expanded={false}>
          <span className="jmap-toggle-label">› {rows[index]?.label ?? "—"}</span>
          <span className="jmap-toggle-meta mono">{index + 1}/{rows.length} ▾</span>
        </button>
      </aside>
    );
  }
  return (
    <aside className="jmap" aria-label="Session journey">
      {onToggleCollapsed && (
        <button type="button" className="jmap-toggle jmap-toggle--open" onClick={onToggleCollapsed} aria-expanded>
          <span className="jmap-toggle-label">Session</span>
          <span className="jmap-toggle-meta">Hide ▴</span>
        </button>
      )}
      <ol className="jmap-list">
        {mark && (
          <li className="jmap-marker" aria-hidden="true" data-testid="jmap-marker"
              style={{ transform: `translateY(${mark.top}px)`, height: mark.height }} />
        )}
        {rows.map((r, i) => (
          <li key={i} className="jmap-item">
            {r.section && <div className={`jmap-section jmap-section--${r.section.kind}`}>{r.section.title}</div>}
            <div ref={i === index ? currentRef : null} aria-current={i === index ? "step" : undefined}
                 className={`jmap-row jmap-row--${r.kind}${i === index ? " jmap-row--current" : i < index ? " jmap-row--past" : ""}`
                            + (r.className ? ` ${r.className}` : "")}>
              <span className="jmap-arrow" aria-hidden>{i === index ? "›" : ""}</span>
              <span className="jmap-dur mono">{r.dur ?? "–"}</span>
              <span className="jmap-label">{r.label}</span>
              {r.meta && <span className="jmap-round mono">{r.meta}</span>}
              {r.extra}
            </div>
          </li>
        ))}
      </ol>
    </aside>
  );
}
