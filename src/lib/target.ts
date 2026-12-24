import { weightStepFor, type WeightStep } from "./weight-step";
import type { SetEntry } from "./log-state";
import type { CircuitBlocks, LastLoggedEntry, Plan, PlannedExercise, SessionDayRow } from "./types";

// ---------------------------------------------------------------------------
// TODAYS-TARGET (Ryan, 2026-12-23; built 12-24). "Last time, 45 pounds for 12
// at RPE 7 ... Shoot for 55." One weight and one rep count for the set coming
// up, from what he really did. Full Body only: a lift with a rep RANGE.
//
//   between sessions   every set at the top of the range, or 2 past it on the
//                      last one, or 3+ left in the tank -> one weight up
//                      otherwise the same weight and one more rep
//   a big jump         when the next weight would not give 8 reps, the weight
//                      stays and reps climb past the top instead, up to 20
//   within a session   3+ left -> one weight up · nothing left or under the
//                      range -> one down · else the same again
//
// Never pushed: a lighter week, pain, a lift the check-in eased, a set with no
// effort logged. A suggestion only; the weight on the card can be changed.
// Unknown is said ("first time"), never filled in with a number.
// ---------------------------------------------------------------------------

export type Why = "first" | "up" | "coasted" | "rep" | "hold" | "no_effort" | "back" | "stuck" | "light" | "pain"
  | "eased" | "climb" | "set_up" | "set_climb" | "set_same" | "set_down" | "reps_only";

export interface Target {
  /** Null = no weight to give (first time, or a lift without one). */
  weight: number | null;
  reps: number | null;
  /** RPE for this set: 1 left on a last set (2 on a big leg lift). */
  cap: number | null;
  /** The last set of the lift: as many good reps as he has. */
  lastSet: boolean;
  why: Why;
  /** The set this came from. */
  from: { weight: number | null; reps: number | null; rpe: number | null; today: boolean } | null;
}

export interface TargetInput {
  plan: Plan;
  ex: PlannedExercise;
  /** 1-based set coming up, and how many there are. */
  setNum: number;
  total: number;
  last: LastLoggedEntry | null;
  /** Sets of this lift logged in this session, before `setNum`. */
  today: readonly SetEntry[];
  days?: readonly SessionDayRow[];
  /** ISO date of the session. */
  date: string;
}

const BACK_AFTER_DAYS = 28;
const STUCK_SESSIONS = 3;
/** 20 to 30 lb is half again as heavy, and 12 good reps do not cover it. Reps
 * climb past the top until the next weight is within reach, up to here. */
const REP_CEILING = 20;
/** The fewest reps ever asked for, on the far side of a big jump. */
const REP_FLOOR = 5;

/** Weight x (1 + possible reps / 30); possible = done + what was left. */
export function estimatedMax(weight: number, reps: number, rpe: number): number {
  return weight * (1 + (reps + 10 - rpe) / 30);
}

/** Good reps at `weight` with `left` in the tank, given an estimated max. */
export function repsAt(max: number, weight: number, left: number): number {
  return Math.floor(30 * (max / weight - 1) + 1e-6) - left;
}

function stepBy(w: number, ws: WeightStep, dir: 1 | -1): number {
  if (ws.values?.length) {
    const vs = dir > 0 ? ws.values : [...ws.values].reverse();
    return vs.find((v) => (v - w) * dir > 0.01) ?? w;
  }
  // From a weight that is not on the rack, the neighbour that is.
  const n = (w - ws.min) / ws.step;
  const k = dir > 0 ? Math.floor(n + 1e-6) + 1 : Math.ceil(n - 1e-6) - 1;
  const next = ws.min + k * ws.step;
  return Math.max(ws.min, ws.max ? Math.min(ws.max, next) : next);
}

/** The heaviest weight in this room not above `w`. */
function atMost(w: number, ws: WeightStep): number {
  if (ws.values?.length) return [...ws.values].reverse().find((v) => v <= w + 0.01) ?? ws.values[0];
  return Math.max(ws.min, Math.min(ws.max || Infinity, ws.min + Math.floor((w - ws.min) / ws.step + 1e-6) * ws.step));
}

/** The best estimate from sets with an effort on them; 0 = nothing to go on. */
function bestEstimate(sets: readonly { weight_lbs: number | null; reps_done: number | null; rpe_actual: number | null }[]): number {
  return Math.max(0, ...sets.map((s) => (s.weight_lbs && s.reps_done && s.rpe_actual != null
    ? estimatedMax(s.weight_lbs, s.reps_done, s.rpe_actual) : 0)));
}

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
const hasPain = (notes: string | null | undefined) => /(^|;\s*)pain=/.test(notes ?? "");

export function isRangeLift(ex: PlannedExercise | null | undefined): boolean {
  return ex?.format === "reps" && ex.rep_low != null && ex.target_reps != null;
}

export function targetFor(p: TargetInput): Target | null {
  const { ex, plan } = p;
  if (!isRangeLift(ex) || plan.blocks?.type !== "circuit") return null;
  const b: CircuitBlocks = plan.blocks;
  const low = ex.rep_low!, top = ex.target_reps!;
  const light = !!b.light;
  const lastSet = !light && p.setNum >= p.total && p.total > 1;
  const cap = ex.rpe_cap ?? b.rpe_cap ?? (light ? 7 : lastSet ? ex.last_set_rpe ?? plan.target_rpe : plan.target_rpe) ?? null;
  const left = 10 - (cap ?? 8);
  const ws = weightStepFor(ex, b.load_config);
  const out = (weight: number | null, reps: number | null, why: Why, from: Target["from"]): Target =>
    ({ weight, reps, cap, lastSet, why, from });
  const ceil = Math.max(top, REP_CEILING);
  // One weight up: only when it still gives a real set, or once reps have
  // climbed as far as they go. Null = not yet, more reps instead.
  const stepUp = (w: number, max: number, repsDone: number): { weight: number; reps: number } | null => {
    const up = stepBy(w, ws, 1);
    if (up <= w) return null;
    if (w === 0) return { weight: up, reps: low };              // the bar's weight is unknown, so there is no estimate
    const can = repsAt(max, up, left);
    if (can >= low) return { weight: up, reps: Math.min(can, top) };
    return repsDone >= ceil ? { weight: up, reps: clamp(can, REP_FLOOR, low) } : null;
  };
  // More reps at the same weight: the ones he left in there, at least one.
  const climb = (repsDone: number, rpe: number) => clamp(repsDone + Math.max(1, Math.round(10 - rpe - left)), low, ceil);
  const eased = ex.load_from != null || ex.load_note != null;

  // Sets done today, or logged today before a reload.
  const today = p.today.filter((s) => s.reps_done != null);
  const priorToday = today.length === 0 && p.setNum > 1 && p.last?.plan_date === p.date;
  const prev = today[today.length - 1] ?? (priorToday ? { ...p.last!, pain: hasPain(p.last!.notes) } : null);
  if (prev?.reps_done != null) {
    const from = { weight: prev.weight_lbs, reps: prev.reps_done, rpe: prev.rpe_actual, today: true };
    const pain = today.some((s) => s.pain) || !!prev.pain;
    if (ws.loadMode === "none") return out(null, clamp(prev.reps_done, low, top), pain ? "pain" : "reps_only", from);
    if (ws.loadMode !== "numeric" || prev.weight_lbs == null) return null;
    const w = prev.weight_lbs;
    // Under the range on the far side of a big jump: build it, don't go back.
    const down = stepBy(w, ws, -1);
    const bigGap = down < w * 0.75;
    const same = clamp(prev.reps_done, bigGap ? Math.min(low, Math.max(REP_FLOOR, prev.reps_done)) : low, light || eased ? top : ceil);
    if (pain) return out(w, same, "pain", from);
    if (light || eased || prev.rpe_actual == null) return out(w, same, light ? "light" : eased ? "eased" : "no_effort", from);
    const max = estimatedMax(w, prev.reps_done, prev.rpe_actual);
    if (prev.rpe_actual <= 7) {
      // What he lifted last time counts too: after a break the weight starts
      // low, and one light set says less about him than his last real session.
      const known = Math.max(max, bestEstimate(today), bestEstimate(p.last?.sets ?? []));
      const up = stepUp(w, known, prev.reps_done);
      if (up) return out(up.weight, up.reps, "set_up", from);
      return out(w, climb(prev.reps_done, prev.rpe_actual), "set_climb", from);
    }
    if (prev.rpe_actual >= 10 || (prev.reps_done < low && !bigGap)) {
      if (down < w) return out(down, clamp(repsAt(max, down, left), low, top), "set_down", from);
    }
    return out(w, same, "set_same", from);
  }

  const entry = p.last;
  const sets = (entry?.sets?.length ? entry.sets : entry ? [entry] : []).filter((s) => s.reps_done != null);
  if (!entry || sets.length === 0) {
    return ws.loadMode === "unknown" ? null : out(null, ws.loadMode === "none" ? low : top, "first", null);
  }
  if (ws.loadMode === "none") {
    const best = Math.max(...sets.map((s) => s.reps_done!));
    const from = { weight: null, reps: best, rpe: entry.rpe_actual, today: false };
    if (light) return out(null, clamp(best - 2, low, top), "light", from);
    return out(null, clamp(best + 1, low, top), "reps_only", from);
  }
  if (ws.loadMode !== "numeric") return null;
  // 0 is a real weight on a plate-loaded bar (the bar counts as 0), and a gap
  // anywhere else.
  const barOnly = ws.values?.[0] === 0;
  const loaded = sets.filter((s) => s.weight_lbs != null && (s.weight_lbs > 0 || barOnly));
  if (loaded.length === 0) return out(null, top, "first", null);
  // The best set: the one that says the most about his strength.
  const best = loaded.reduce((a, s) =>
    estimatedMax(s.weight_lbs!, s.reps_done!, s.rpe_actual ?? 10) > estimatedMax(a.weight_lbs!, a.reps_done!, a.rpe_actual ?? 10) ? s : a);
  const W = best.weight_lbs!;
  const atW = loaded.filter((s) => s.weight_lbs === W);
  const reps = Math.max(...atW.map((s) => s.reps_done!));
  const from = { weight: W, reps: best.reps_done, rpe: best.rpe_actual, today: false };
  // A weight from another room may not be on this rack.
  const here = atMost(W, ws);
  const max = estimatedMax(W, best.reps_done!, best.rpe_actual ?? 10);
  // No estimate comes from an empty bar: start its next weight at the bottom.
  const aim = (w: number) => clamp(W > 0 ? repsAt(max, w, left) : w > 0 ? low : reps, low, top);
  const atSame = here === W ? null : aim(here);

  if (eased && ex.target_load_lbs != null) return out(ex.target_load_lbs, top, "eased", from);
  if (eased) return out(here, clamp(reps, low, top), "eased", from);
  if (entry.plan_date && daysBetween(entry.plan_date, p.date) > BACK_AFTER_DAYS) {
    const w = atMost(W * 0.9, ws);
    return out(w, aim(w), "back", from);
  }
  const past = historyOf(ex.name, p.days ?? [], p.date);
  if (hasPain(entry.notes) || past[0]?.pain) return out(here, clamp(reps, low, top), "pain", from);
  if (light) return out(here, clamp(Math.min(reps, top) - 2, low, top), "light", from);
  if (best.rpe_actual == null) return out(here, atSame ?? clamp(reps, low, top), "no_effort", from);
  const earned = (atW.length > 1 && atW.every((s) => s.reps_done! >= top)) || reps >= top + 2;
  const coasted = atW.every((s) => s.rpe_actual != null && s.rpe_actual <= 7);
  if ((earned || coasted) && here === W) {
    const up = stepUp(here, max, Math.min(...atW.map((s) => s.reps_done!)));
    if (up) return out(up.weight, up.reps, earned ? "up" : "coasted", from);
    if (stepBy(here, ws, 1) > here) return out(here, climb(reps, best.rpe_actual), "climb", from);
  }
  const run = past.slice(0, STUCK_SESSIONS);
  if (run.length === STUCK_SESSIONS && run.every((d) => d.weight === W) && run[0].reps <= run[STUCK_SESSIONS - 1].reps
      && run[0].reps < top) {
    const w = atMost(W * 0.9, ws);
    if (w < here) return out(w, aim(w), "stuck", from);
  }
  if (atSame != null) return out(here, atSame, "hold", from);
  if (reps >= top) return out(here, clamp(reps, top, ceil), "hold", from);
  const floor = stepBy(here, ws, -1) < here * 0.75 ? Math.min(low, Math.max(REP_FLOOR, reps + 1)) : low;
  return out(here, clamp(reps + 1, floor, top), "rep", from);
}

/** Sessions of one lift before `date`, newest first: heaviest weight, most reps at it. */
function historyOf(name: string, days: readonly SessionDayRow[], date: string) {
  const byDay = new Map<string, { weight: number; reps: number; pain: boolean }>();
  for (const d of days) {
    if (d.plan_date >= date) continue;
    for (const s of d.sets ?? []) {
      if (s.exercise !== name || s.is_skipped || s.weight_lbs == null || s.reps_done == null) continue;
      const cur = byDay.get(d.plan_date);
      const pain = hasPain(s.notes) || !!cur?.pain;
      if (!cur || s.weight_lbs > cur.weight) byDay.set(d.plan_date, { weight: s.weight_lbs, reps: s.reps_done, pain });
      else byDay.set(d.plan_date, { ...cur, pain, reps: s.weight_lbs === cur.weight ? Math.max(cur.reps, s.reps_done) : cur.reps });
    }
  }
  return [...byDay.entries()].sort(([a], [b]) => b.localeCompare(a)).map(([, v]) => v);
}

/** Did that set beat every estimate on record? Only with something to beat. */
export function isRecord(name: string, set: SetEntry, last: LastLoggedEntry | null, days: readonly SessionDayRow[],
                         earlier: readonly SetEntry[] = []): boolean {
  const est = (s: { weight_lbs: number | null; reps_done: number | null; rpe_actual: number | null }) =>
    s.weight_lbs && s.reps_done && s.rpe_actual != null ? estimatedMax(s.weight_lbs, s.reps_done, s.rpe_actual) : null;
  const now = est(set);
  if (now == null) return false;
  const past = [
    ...(last?.sets ?? (last ? [last] : [])),
    ...days.flatMap((d) => (d.sets ?? []).filter((s) => s.exercise === name && !s.is_skipped)),
  ].map(est).filter((n): n is number => n != null);
  if (past.length === 0) return false;
  return now > Math.max(...past, ...earlier.map(est).filter((n): n is number => n != null)) * 1.005;
}
