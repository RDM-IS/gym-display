import type { PlannedExercise } from "./types";

// BOTH-SIDES (Ryan, 2026-12-24): "side plank ... there's no swap time. it shows
// 30 seconds, and I have to swap at like 13 seconds to hit both sides."
// A timed one-sided move is one step that runs side, swap, side. artemis
// knowledge/sides.py sends the hold for one side (side_sec) and a step length
// that already includes the swap, so the swap is what is left over.

export type SidePhase = "first" | "swap" | "second";
export interface SideNow {
  phase: SidePhase;
  /** Seconds left in this phase, and how long it is. */
  left: number;
  len: number;
}

/** Null for a move that isn't done one side at a time. */
export function sideNow(sideSec: number | null | undefined, totalSec: number, remaining: number): SideNow | null {
  if (!sideSec || totalSec < 2 * sideSec) return null;
  const swap = totalSec - 2 * sideSec;
  if (remaining > sideSec + swap) return { phase: "first", left: remaining - sideSec - swap, len: sideSec };
  if (remaining > sideSec) return { phase: "swap", left: remaining - sideSec, len: swap };
  return { phase: "second", left: remaining, len: sideSec };
}

export const SIDE_LABEL: Record<SidePhase, string> = {
  first: "First side", swap: "Switch sides", second: "Second side",
};

/** Seconds actually held: both sides, without the swap. What gets logged. */
export function heldSec(ex: Pick<PlannedExercise, "duration_sec" | "side_sec">): number | null {
  return ex.side_sec ? 2 * ex.side_sec : ex.duration_sec ?? null;
}
