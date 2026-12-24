import { describe, expect, it } from "vitest";
import { estimatedMax, isRecord, repsAt, targetFor, type TargetInput } from "../src/lib/target";
import { afterSet, coachLine, spokenTarget } from "../src/lib/coach";
import type { LastLoggedEntry, Plan, PlannedExercise, SessionDayRow } from "../src/lib/types";

// Synthetic weights, outside anything real (PUBLIC-FIXTURES): 500 lb and up.
const EX = { name: "DB bench press", format: "reps", target_reps: 12, rep_low: 8, last_set_rpe: 9,
  equipment_class: "dumbbell", segment: 0 } as unknown as PlannedExercise;
const plan = (o: Record<string, unknown> = {}, ex: PlannedExercise = EX) => ({ plan_id: 1, plan_date: "2031-02-03", target_rpe: 8,
  session_type: "strength_fb_a", blocks: { type: "circuit", exercises: [ex], rounds: 3, min_rest: true,
    load_config: { dumbbell: { mode: "total", step: 10, min: 500, max: 900 } }, ...o } }) as unknown as Plan;
type S = [number | null, number, number | null];
const entry = (sets: S[], date = "2031-01-31", notes: string | null = null) => ({ exercise: EX.name, plan_date: date,
  weight_lbs: sets[sets.length - 1][0], reps_done: sets[sets.length - 1][1], rpe_actual: sets[sets.length - 1][2], notes,
  sets: sets.map(([weight_lbs, reps_done, rpe_actual]) => ({ weight_lbs, reps_done, rpe_actual })) }) as unknown as LastLoggedEntry;
const t = (o: Partial<TargetInput> = {}) => {
  const got = targetFor({ plan: plan(), ex: EX, setNum: 1, total: 3, last: null, today: [], date: "2031-02-03", ...o });
  return got && [got.why, got.weight, got.reps, got.cap];
};
const done = (n: number, w: number, r: number, rpe: number | null, pain = false) =>
  ({ set_num: n, weight_lbs: w, reps_done: r, rpe_actual: rpe, pain });

describe("the first set, from last time", () => {
  it("every set at the top earns the next weight, with the reps that weight allows", () => {
    expect(t({ last: entry([[600, 12, 8], [600, 12, 8], [600, 12, 9]]) })).toEqual(["up", 610, 11, 8]);
  });
  it("two past the top on the last set earns it too", () => {
    expect(t({ last: entry([[600, 11, 8], [600, 14, 9]]) })![0]).toBe("up");
  });
  it("otherwise the same weight and one more rep", () => {
    expect(t({ last: entry([[600, 10, 8], [600, 9, 8]]) })).toEqual(["rep", 600, 11, 8]);
  });
  it("three or more left on every set goes up", () => {
    expect(t({ last: entry([[600, 10, 7], [600, 10, 6]]) })![0]).toBe("coasted");
  });
  it("no effort logged: same weight, and never a guess", () => {
    expect(t({ last: entry([[600, 12, null]]) })).toEqual(["no_effort", 600, 12, 8]);
  });
  it("more than four weeks off: 10% lighter, rounded down to the rack", () => {
    expect(t({ last: entry([[600, 12, 8], [600, 12, 8]], "2030-12-20") })!.slice(0, 2)).toEqual(["back", 540]);
  });
  it("pain, a lighter week and an eased lift are never pushed", () => {
    const great = entry([[600, 12, 6], [600, 14, 6]]);
    expect(t({ last: { ...great, notes: "pain=shoulder:2" } })!.slice(0, 2)).toEqual(["pain", 600]);
    expect(t({ last: great, plan: plan({ light: true }) })).toEqual(["light", 600, 10, 7]);
    const eased = { ...EX, load_from: 600, target_load_lbs: 510 };
    expect(t({ last: great, ex: eased, plan: plan({}, eased) })!.slice(0, 2)).toEqual(["eased", 510]);
  });
  it("three sessions at one weight without a rep gained: drop 10% and rebuild", () => {
    const day = (d: string, r: number) => ({ plan_date: d, sets: [{ exercise: EX.name, weight_lbs: 600, reps_done: r, rpe_actual: 9 }] }) as unknown as SessionDayRow;
    const days = [day("2031-01-31", 9), day("2031-01-24", 9), day("2031-01-17", 9)];
    expect(t({ last: entry([[600, 9, 9]]), days })!.slice(0, 2)).toEqual(["stuck", 540]);
    expect(t({ last: entry([[600, 9, 9]]), days: days.slice(0, 2) })![0]).toBe("rep");
  });
  it("first time says so, with no number", () => {
    expect(t()).toEqual(["first", null, 12, 8]);
  });
  it("a weight that is not on this rack comes down to one that is", () => {
    expect(t({ last: entry([[605, 10, 8]]) })!.slice(0, 2)).toEqual(["hold", 600]);
  });
  it("the heaviest weight in the room is the ceiling", () => {
    expect(t({ last: entry([[900, 12, 8], [900, 12, 8]]) })!.slice(0, 2)).toEqual(["hold", 900]);
  });
  it("a lift without a rep range, or a room it can't read, gets none", () => {
    const plain = { ...EX, rep_low: null };
    expect(t({ ex: plain, plan: plan({}, plain), last: entry([[600, 12, 8]]) })).toBeNull();
    expect(t({ plan: plan({ load_config: null }), last: entry([[600, 12, 8]]) })).toBeNull();
  });
});

// The Smith bar is counted as 0 (load_config), so a set with only the bar is a
// weight of 0: a lift he has done, not a new one.
describe("a set with only the bar", () => {
  const SM = { ...EX, name: "Smith squat", equipment_class: "smith" } as unknown as PlannedExercise;
  const sm = (sets: S[], date?: string) => t({ ex: SM, last: entry(sets, date),
    plan: plan({ load_config: { smith: { mode: "numeric", step: 10, min: 0, max: 40, bar: 0, plates: [5, 10] } } }, SM) });
  it("earns the first plates, and until then asks for one more rep", () => {
    expect(sm([[0, 12, 8], [0, 12, 8]])).toEqual(["up", 10, 8, 8]);
    expect(sm([[0, 9, 8], [0, 8, 8]])).toEqual(["rep", 0, 10, 8]);
  });
  it("after a break is still the bar, with a real rep count", () => {
    expect(sm([[0, 10, 8]], "2030-12-20")).toEqual(["back", 0, 10, 8]);
  });
  it("is said and shown as the empty bar", () => {
    const got = targetFor({ plan: plan({ load_config: { smith: { mode: "numeric", step: 10, min: 0, max: 40, bar: 0, plates: [5, 10] } } }, SM),
      ex: SM, setNum: 1, total: 3, last: entry([[0, 9, 8]]), today: [], date: "2031-02-03" })!;
    expect(spokenTarget("Smith squat", got, "s", () => true)).toMatch(/Last time, the empty bar for 9, 2 left\. Today, the empty bar for 10\./);
  });
  it("a blank weight on a dumbbell is still unknown", () => {
    expect(t({ last: entry([[0, 12, 8]]) })![0]).toBe("first");
  });
});

describe("the next set, from the one just done", () => {
  const next = (s: ReturnType<typeof done>, n = 2, o: Partial<TargetInput> = {}) => t({ setNum: n, today: [s], ...o });
  it("too easy goes up, too hard comes down, right stays", () => {
    expect(next(done(1, 600, 12, 6))!.slice(0, 2)).toEqual(["set_up", 610]);
    expect(next(done(1, 600, 12, 10))!.slice(0, 2)).toEqual(["set_down", 590]);
    expect(next(done(1, 600, 6, 9))!.slice(0, 2)).toEqual(["set_down", 590]);
    expect(next(done(1, 600, 10, 8))).toEqual(["set_same", 600, 10, 8]);
    expect(next(done(1, 600, 10, null))!.slice(0, 2)).toEqual(["no_effort", 600]);
  });
  it("pain holds it, however easy it was", () => {
    expect(next(done(1, 600, 12, 6, true))!.slice(0, 2)).toEqual(["pain", 600]);
  });
  it("the last set stops with one left", () => {
    expect(next(done(2, 600, 10, 8), 3)).toEqual(["set_same", 600, 10, 9]);
    expect(next(done(1, 600, 10, 8), 2, { total: 2, plan: plan({ light: true }) })).toEqual(["light", 600, 10, 7]);
  });
  it("after a reload, today's last logged set stands in", () => {
    expect(t({ setNum: 2, last: entry([[600, 12, 6]], "2031-02-03") })!.slice(0, 2)).toEqual(["set_up", 610]);
  });
});

describe("the arithmetic and the words", () => {
  it("12 with 3 left is 15 possible", () => {
    expect(estimatedMax(600, 12, 7)).toBe(900);
    expect(repsAt(900, 600, 3)).toBe(12);
  });
  it("a record needs something to beat", () => {
    const s = done(1, 610, 12, 8);
    expect(isRecord(EX.name, s, null, [])).toBe(false);
    expect(isRecord(EX.name, s, entry([[600, 12, 8]]), [])).toBe(true);
    expect(isRecord(EX.name, s, entry([[620, 12, 8]]), [])).toBe(false);
    expect(isRecord(EX.name, { ...s, rpe_actual: null }, entry([[600, 12, 8]]), [])).toBe(false);
  });
  const up = targetFor({ plan: plan(), ex: EX, setNum: 1, total: 3, date: "2031-02-03", today: [],
    last: entry([[600, 12, 8], [600, 12, 8]]) })!;
  it("says last time, then today, then the order; and drops them when the rest is short", () => {
    const all = spokenTarget("DB bench press", up, "x", () => true)!;
    expect(all).toMatch(/^DB bench press next\. Last time, 600 for 12, 2 left\. Today, 610 for 1\d\. .+/);
    expect(spokenTarget("DB bench press", up, "x", (s) => s.length < 50)).toBe(`DB bench press next. Today, 610 for ${up.reps}.`);
    expect(spokenTarget("DB bench press", up, "x", () => false)).toBeNull();
  });
  it("the last set gets the last-set order, and coasting gets called out", () => {
    expect(coachLine({ ...up, lastSet: true, cap: 9 }, "x")).toBe("Last set. Every good rep until 1 is left.");
    expect(coachLine({ ...up, lastSet: true, cap: 8 }, "x")).toBe("Last set. Every good rep until 2 are left.");
    expect(afterSet(done(1, 600, 12, 6), { record: false, push: true, seed: "x", next: null })?.loud).toBe(true);
    expect(afterSet(done(1, 600, 12, 6), { record: false, push: false, seed: "x", next: null })).toBeNull();
    expect(afterSet(done(1, 600, 12, 8), { record: false, push: true, seed: "x", next: null })).toBeNull();
  });
});

// Claude Code, #33: 12 easy reps said "Load it" and then gave the same weight,
// and 20 x 15 asked for 30 x 8 when the estimate gave 1. A rack with big jumps.
describe("when the next weight is a big jump", () => {
  const rack = plan({ load_config: { dumbbell: { mode: "total", step: 500, min: 500, max: 2000 } } });
  const at = (o: Partial<TargetInput>) => t({ plan: rack, ...o });
  it("between sessions the reps climb past the top first", () => {
    expect(at({ last: entry([[500, 12, 8], [500, 12, 8]]) })).toEqual(["climb", 500, 13, 8]);
    expect(at({ last: entry([[500, 12, 6], [500, 12, 6]]) })).toEqual(["climb", 500, 14, 8]);
  });
  it("20 reps on every set earns it, with an honest rep count", () => {
    expect(at({ last: entry([[500, 20, 8], [500, 19, 8]]) })![0]).toBe("climb");
    expect(at({ last: entry([[500, 20, 8], [500, 20, 8]]) })).toEqual(["up", 1000, 5, 8]);
  });
  it("then builds at the new weight instead of going back", () => {
    expect(at({ last: entry([[1000, 5, 8], [1000, 5, 8]]) })).toEqual(["rep", 1000, 6, 8]);
    expect(at({ setNum: 2, today: [done(1, 1000, 5, 8)] })).toEqual(["set_same", 1000, 5, 8]);
    expect(at({ setNum: 2, today: [done(1, 1000, 5, 10)] })![0]).toBe("set_down");
  });
  it("within a session an easy set asks for more reps, and the words agree", () => {
    const easy = done(1, 500, 12, 6);
    const next = targetFor({ plan: rack, ex: EX, setNum: 2, total: 3, last: null, today: [easy], date: "2031-02-03" })!;
    expect([next.why, next.weight, next.reps]).toEqual(["set_climb", 500, 14]);
    for (const seed of ["a", "b", "c", "d"]) {
      expect(afterSet(easy, { record: false, push: true, seed, next })!.text).toMatch(/more reps/i);
      expect(afterSet(easy, { record: false, push: true, seed, next: { ...next, why: "set_up" } })!.text).toMatch(/heavier|load it/i);
      expect(afterSet(easy, { record: false, push: true, seed, next: null })!.text).toMatch(/next time/i);
    }
  });
  it("a lift without a weight: the card holds the reps, so nobody asks for more", () => {
    const TRX = { ...EX, name: "TRX row", equipment_class: "bodyweight" } as unknown as PlannedExercise;
    const p = plan({}, TRX);
    const next = (reps: number) => targetFor({ plan: p, ex: TRX, setNum: 2, total: 3, last: null, date: "2031-02-03",
      today: [{ ...done(1, 0, reps, 6), weight_lbs: null }] })!;
    const same = next(10), more = next(6);
    expect([same.why, same.weight, same.reps, more.reps]).toEqual(["reps_only", null, 10, 8]);
    for (const seed of ["a", "b", "c", "d"]) {
      const say = (reps: number, n: typeof same) =>
        afterSet({ ...done(1, 0, reps, 6), weight_lbs: null }, { record: false, push: true, seed, next: n })!.text;
      expect(say(10, same)).toMatch(/same|hold/i);
      expect(say(10, same)).not.toMatch(/more reps|heavier|load it/i);
      expect(coachLine(same, seed)).not.toMatch(/one more|beat/i);
      expect(say(6, more)).toMatch(/more reps/i);
      expect(coachLine(more, seed)).toMatch(/one more|beat/i);
    }
  });
  it("after a break, his last real session says he can take the jump", () => {
    const last = entry([[1000, 12, 7]], "2030-12-20");
    expect(at({ last })!.slice(0, 2)).toEqual(["back", 500]);
    expect(at({ last, setNum: 2, today: [done(1, 500, 12, 6)] })).toEqual(["set_up", 1000, 12, 8]);
  });
  it("an easy set with only the bar gets the first plates", () => {
    const SM = { ...EX, name: "Smith squat", equipment_class: "smith" } as unknown as PlannedExercise;
    expect(t({ ex: SM, setNum: 2, today: [done(1, 0, 12, 6)],
      plan: plan({ load_config: { smith: { mode: "numeric", step: 10, min: 0, max: 40, bar: 0, plates: [5, 10] } } }, SM) }))
      .toEqual(["set_up", 10, 8, 8]);
  });
  it("whatever he logs, light or heavy, the call after an easy set matches the next card", () => {
    for (const step of [5, 10]) for (let w = 500; w <= 505; w += 5) for (let reps = 5; reps <= 22; reps++) for (const rpe of [6, 7]) {
      const p = plan({ load_config: { dumbbell: { mode: "total", step: step * 40, min: 500, max: 2000 } } });
      const next = targetFor({ plan: p, ex: EX, setNum: 2, total: 3, last: null, today: [done(1, w, reps, rpe)], date: "2031-02-03" })!;
      const more = next.weight! > w || next.reps! > reps || reps >= 20;
      expect(more, `${w}x${reps}@${rpe} -> ${next.weight}x${next.reps}`).toBe(true);
    }
  });
});
