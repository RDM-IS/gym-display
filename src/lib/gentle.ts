import { loggedCountFor, totalSetsFor, type ServerLoggedCount, type SessionSets } from "./log-state";
import type { LogExerciseIn, Plan } from "./types";

// Mobility and core: no weight and no effort score. Each move logs itself, and
// the session's own row says how many moves were done. artemis reads that line
// (week_program.HALF_MOVES_SQL): the session counts from half.
export const GENTLE: ReadonlySet<string> = new Set(["mobility", "core", "mobility_core"]);

/** What the end screen last recorded, so coming back to it doesn't write the
 * same thing again. Cleared when a workout starts: a second session the same day
 * can end at the same count. */
export const recorded = { last: "" };
export function newGentleSession(): void { recorded.last = ""; }

export interface Moves { done: number; total: number }

export function movesDone(plan: Plan, sets: SessionSets, server: ServerLoggedCount): Moves {
  const names = new Set(plan.blocks?.type === "circuit" ? (plan.blocks.exercises ?? []).map((e) => e.name) : []);
  const m = { done: 0, total: 0 };
  for (const name of names) {
    const total = totalSetsFor(plan, name);
    m.total += total;
    m.done += Math.min(total, loggedCountFor(name, sets, server));
  }
  return m;
}

/** The fewest moves that count as doing it. */
export const movesNeeded = (total: number) => Math.ceil(total / 2);

export function gentleSummary(plan: Plan, m: Moves, elapsed_sec: number, note = ""): LogExerciseIn {
  const line = `${plan.session_type}: ${m.done} of ${m.total} moves done, ${Math.floor(elapsed_sec / 60)} min`;
  return {
    plan_id: plan.plan_id,
    log_type: "session_summary",
    sets: [{ rpe_actual: null }],
    // The count comes first, so nothing he types can be read as one.
    notes: note.trim() ? `${line} · ${note.trim()}` : line,
  };
}
