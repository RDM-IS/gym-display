import { SPRINT_WARMUP_SEC, type RcPrescription, type RcRound } from "./row-circuit";
import type { SprintPlan, SteadyMachine } from "./week-program";
import type { Plan } from "./types";
import { ADHOC_PLAN_ID } from "./adhoc";

// ---------------------------------------------------------------------------
// SPRINTS (Ryan, 2026-12-23): "Recover Pace? [3:00] + [18] / Sprint Pace?
// [1:00] + [32]". He picks both times and both paces; nothing progresses by
// itself. It runs on the row screens' own player, logged under its own exercise
// name so the ladder's history never sees it.
// ---------------------------------------------------------------------------

export const COOLDOWN_SEC = 180;
export const SPRINT_LIMITS = {
  rounds: [1, 15], time: [15, 600], easy_rate: [14, 30], hard_rate: [18, 40],
} as const;

export const DEFAULT_SPRINTS: SprintPlan = {
  rounds: 5, hard_sec: 120, easy_sec: 120, hard_rate: 28, easy_rate: 18 };
/** The example he gave: ten short ones. */
export const SHORT_SPRINTS: SprintPlan = {
  rounds: 10, hard_sec: 60, easy_sec: 180, hard_rate: 32, easy_rate: 18 };

const KEY = "gym_sprints_last";

function clamp(v: unknown, [lo, hi]: readonly [number, number], fallback: number): number {
  return typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : fallback;
}

export function cleanSprints(p: Partial<SprintPlan> | null | undefined, base = DEFAULT_SPRINTS): SprintPlan {
  return {
    rounds: clamp(p?.rounds, SPRINT_LIMITS.rounds, base.rounds),
    hard_sec: clamp(p?.hard_sec, SPRINT_LIMITS.time, base.hard_sec),
    easy_sec: clamp(p?.easy_sec, SPRINT_LIMITS.time, base.easy_sec),
    hard_rate: clamp(p?.hard_rate, SPRINT_LIMITS.hard_rate, base.hard_rate),
    easy_rate: clamp(p?.easy_rate, SPRINT_LIMITS.easy_rate, base.easy_rate),
  };
}

export function lastSprints(): SprintPlan | null {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? cleanSprints(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

export function rememberSprints(p: SprintPlan): void {
  try { localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* a convenience only */ }
}

/** What the screen opens on. From the plan: the plan's times, and his own last
 * paces when the hard pieces are the same length. Otherwise his last settings. */
export function openingSprints(plan: SprintPlan | null, last: SprintPlan | null): SprintPlan {
  if (!plan) return last ?? DEFAULT_SPRINTS;
  const p = cleanSprints(plan);
  return last && last.hard_sec === p.hard_sec
    ? { ...p, hard_rate: last.hard_rate, easy_rate: last.easy_rate } : p;
}

export function sprintTotalSec(p: SprintPlan): number {
  return SPRINT_WARMUP_SEC + p.rounds * p.hard_sec + (p.rounds - 1) * p.easy_sec + COOLDOWN_SEC;
}

/** The settings as a prescription the row player can run. Every lever is the
 * same: there is no "+1" to choose here. */
export function sprintPrescription(p: SprintPlan): RcPrescription {
  const rounds: RcRound[] = Array.from({ length: p.rounds },
    (_, i) => ({ round: i + 1, work_sec: p.hard_sec, spm: p.hard_rate }));
  const opt = { ok: true, reason: null, rounds, row_sec: p.rounds * p.hard_sec, label: "as set" };
  return {
    available: true, kind: "sprints", session_type: "row_sprints", display_name: "Row sprints",
    unit: "spm", modality: "row", device: "water", row_exercise: "Row sprints",
    rounds: p.rounds, min_rounds: SPRINT_LIMITS.rounds[0], max_rounds: SPRINT_LIMITS.rounds[1],
    base: rounds, has_history: false, last_rounds: p.rounds,
    options: { rate: { ...opt, lever: "rate" }, time: { ...opt, lever: "time" }, repeat: { ...opt, lever: "repeat" } },
    default: "repeat", why: "",
    rest: { sec: p.easy_sec, rate: p.easy_rate },
    timing: { station_sec: 0, off_rower_sec: 0, between_moves_sec: 0, back_on_rower_sec: 0,
              cooldown_sec: COOLDOWN_SEC },
    stations: [], last_reps: {},
  };
}

// ---------------------------------------------------------------------------
// STEADY: one pace, start to finish. It runs as an ordinary steady cardio
// session, so the timer, the finish card and the history are the ones there.
// ---------------------------------------------------------------------------

export const STEADY_NAME: Record<SteadyMachine, string> = {
  row: "Easy row", bike: "Easy ride", treadmill: "Incline walk", run: "Easy run" };
const DEVICE: Record<SteadyMachine, string> = {
  row: "water", bike: "indoor trainer", treadmill: "treadmill", run: "treadmill" };

export function steadyPlan(machine: SteadyMachine, minutes: number, today: string, rate = 20): Plan {
  return {
    plan_id: ADHOC_PLAN_ID, plan_date: today, phase: 1, week_num: 1, session_type: "cardio_z2",
    target_rpe: 4, est_duration_min: minutes, is_skipped: false,
    blocks: {
      type: "steady", display_name: STEADY_NAME[machine], duration_min: minutes,
      intensity: machine === "row" ? `Hold ${rate}. Full sentences the whole way.`
        : "Full sentences the whole way.",
      cardio: { modality: machine === "run" ? "treadmill" : machine, device: DEVICE[machine] },
    },
  };
}
