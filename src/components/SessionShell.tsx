import type { HTMLAttributes, ReactNode } from "react";
import SyncBadge from "./SyncBadge";
import SoundBadge from "./SoundBadge";
import { useMediaQuery } from "../lib/use-media";

// ---------------------------------------------------------------------------
// ONE-SESSION-LAYOUT (Ryan, 2026-12-23): "all sessions should be more
// standardized in UI. List of exercises with marker on the left. Cards (if
// applicable) on the right, buttons across the bottom. With animations."
//
//   bar      where he is · total time · sound
//   list     every step, a marker sliding to the current one   (SessionList)
//   stage    the current step: name, moving figure, cards      (StageCards)
//   buttons  Prev · Pause · Skip · (busy) · End/More, five fixed slots
//
// Strength, mobility, core, yoga, rowing, riding and running all render through
// this. A screen decides what goes IN a part, never where the part is.
// ---------------------------------------------------------------------------

/** Portrait or a narrow Split View: the list folds to a strip above the stage. */
export function useStacked(): boolean {
  return useMediaQuery("(orientation: portrait), (max-width: 700px)");
}

export function SessionShell({ className = "", label, labelTestId, clock, stacked, paused = false, list, stage,
                               stageClass = "", progress = null, controls, children }: {
  /** Tint and mode classes for the whole screen. */
  className?: string;
  label: ReactNode;
  labelTestId?: string;
  clock: ReactNode;
  stacked: boolean;
  paused?: boolean;
  list: ReactNode;
  /** Handlers, test ids and children of the stage. */
  stage: HTMLAttributes<HTMLElement> & { [data: `data-${string}`]: unknown };
  stageClass?: string;
  /** 0..1 of the current step gone, or null when it has no end. */
  progress?: number | null;
  controls: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className={`workout ${className}${paused ? " workout--paused" : ""}${stacked ? " workout--stacked" : ""}`}>
      <header className="workout-bar">
        <span className="workout-bar-label" data-testid={labelTestId}>{label}</span>
        <span className="mono">{clock}</span>
        <span className="workout-bar-spacer" />
        <SyncBadge />
        <SoundBadge />
      </header>
      <div className="workout-grid">
        {list}
        <div className="stage-col">
          <div className="stage-progress" aria-hidden="true">
            {progress != null && <span style={{ transform: `scaleX(${Math.min(1, Math.max(0, progress))})` }} />}
          </div>
          <main {...stage} className={`workout-pane ${stageClass}`} />
        </div>
      </div>
      <div className="workout-actions" data-testid="workout-actions">{controls}</div>
      {children}
    </div>
  );
}

/** The bottom row for sessions that need nothing beyond the basics. The fourth
 * slot is strength's "Busy": left empty so End sits where More does. */
export function SessionControls({ onPrev, prevDisabled, paused, onPause, pauseDisabled = false, onSkip,
                                  skipDisabled = false, onEnd, endLabel = "End" }: {
  onPrev: () => void; prevDisabled: boolean;
  paused: boolean; onPause: () => void; pauseDisabled?: boolean;
  onSkip: () => void; skipDisabled?: boolean;
  onEnd: () => void; endLabel?: string;
}) {
  return (
    <div className="workout-controls">
      <button type="button" className="btn" onClick={onPrev} disabled={prevDisabled} aria-label="Previous step">◀ Prev</button>
      <button type="button" className="btn" onClick={onPause} disabled={pauseDisabled} aria-label={paused ? "Resume" : "Pause"}>
        {paused ? "▶ Resume" : "⏸ Pause"}
      </button>
      <button type="button" className="btn" onClick={onSkip} disabled={skipDisabled} aria-label="Skip to next"
              data-testid="session-skip">Skip ▶</button>
      <span className="workout-slot" aria-hidden="true" />
      <button type="button" className="btn" onClick={onEnd} data-testid="session-end">{endLabel}</button>
    </div>
  );
}

/** "End here?" over the stage, with the clock already held. */
export function EndAsk({ onKeep, onEnd }: { onKeep: () => void; onEnd: () => void }) {
  return (
    <div className="stage-over stage-over--ask" data-testid="end-ask" role="dialog" aria-label="End here?" data-no-swipe
         onPointerDown={(e) => e.stopPropagation()} onPointerUp={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}>
      <div>End here?</div>
      <div className="stage-ask-row">
        <button type="button" className="btn" onClick={onKeep}>Keep going</button>
        <button type="button" className="btn btn--primary" onClick={onEnd}>End and save</button>
      </div>
    </div>
  );
}

export interface StageCard {
  label: string;
  value: string;
  unit?: string | null;
  testId?: string;
  sub?: string | null;
  /** The number to hold: drawn in the accent. */
  accent?: boolean;
}

/** The number cards on the stage. Each numeral fills its card, so a longer
 * value gets smaller rather than wider and nothing beside it moves. */
export function StageCards({ cards, mode }: { cards: StageCard[]; mode?: "rest" }) {
  return (
    <div className="scards">
      {cards.map((c) => (
        <section key={c.label} className="scard" aria-label={`${c.label} ${c.value}${c.unit ? ` ${c.unit}` : ""}`}>
          <div className="scard-label">{c.label}</div>
          <div className={`scard-num mono${c.accent ? " scard-num--accent" : ""}`} data-testid={c.testId} data-mode={mode}
               style={{ ["--chars" as string]: String(Math.max(3, c.value.length + (c.unit ? 0.9 : 0))) }}>
            {c.value}{c.unit && <span className="scard-unit">{c.unit}</span>}
          </div>
          {c.sub && <div className="scard-sub">{c.sub}</div>}
        </section>
      ))}
    </div>
  );
}
