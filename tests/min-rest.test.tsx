import { useState } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import WorkoutScreen from "../src/screens/WorkoutScreen";
import SetupScreen from "../src/screens/SetupScreen";
import { swapAlt } from "../src/lib/swap-alt";
import { flattenBlocksToSteps, nextCursor, nextExerciseFor, prevCursor, type Cursor } from "../src/lib/steps";
import { initTimer, selectIsHolding, selectRemainingSec, timerReducer, type TimerState } from "../src/lib/timer";
import { repsDropped, type SessionSets } from "../src/lib/log-state";
import { promptTarget } from "../src/lib/strength-cues";
import type { CircuitBlocks, Plan } from "../src/lib/types";

// FULLBODY-ABC: the minimum rest. Synthetic weights only.
const ex = (name: string, segment: number, min_rest_sec: number, over = {}) => ({
  name, segment, min_rest_sec, rest_after_sec: min_rest_sec, format: "reps" as const,
  target_reps: 12, rep_low: 8, equipment_class: "dumbbell" as const, ...over });
const BLOCKS: CircuitBlocks = {
  type: "circuit", display_name: "Full Body A", rounds: 2, min_rest: true, unpaired_rest_sec: 120,
  load_config: { dumbbell: { mode: "numeric", step: 5, min: 5, max: 1000 } },
  segments: [{ title: "Pair 1", rounds: 2, rest_between_rounds_sec: 60 },
             { title: "Pair 2", rounds: 1, rest_between_rounds_sec: 60 }],
  exercises: [
    ex("Squat", 0, 90, { alt: { name: "Goblet", equipment_class: "dumbbell" }, equipment_class: "smith",
                         notes: "8-12 reps; Set the stops" }),
    ex("Row", 0, 60), ex("Press", 1, 60), ex("Side plank", 1, 60, { format: "duration", duration_sec: 30 })],
};
const PLAN = { plan_id: -1, plan_date: "2031-01-06", phase: 2, week_num: 1, session_type: "strength_fb_a",
  target_rpe: 8, est_duration_min: 43, is_skipped: false,
  blocks: { ...BLOCKS, exercises: BLOCKS.exercises!.map((e) => ({ ...e, equipment_class: "dumbbell" })) } } as Plan;

afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

function walk(): string[] {
  const { steps } = flattenBlocksToSteps(BLOCKS);
  const out: string[] = [];
  let c: Cursor | null = { stepIndex: 0, currentRound: 1 };
  while (c) {
    const s = steps[c.stepIndex];
    out.push(s.kind === "exercise" ? s.label : `rest ${s.duration_sec} after ${s.precedingExerciseRef?.name}`);
    c = nextCursor(steps, c);
  }
  return out;
}

describe("the walk", () => {
  it("every set is followed by its own rest, the last of each pair included", () => {
    expect(walk()).toEqual([
      "Squat", "rest 90 after Squat", "Row", "rest 60 after Row",
      "Squat", "rest 90 after Squat", "Row", "rest 60 after Row",
      "Press", "rest 60 after Press", "Side plank", "rest 60 after Side plank"]);
  });

  it("the rest after a pair leads to the next pair, and the very last leads nowhere", () => {
    const { steps } = flattenBlocksToSteps(BLOCKS);
    expect(nextExerciseFor(steps, 3, 1)?.name).toBe("Squat");
    expect(nextExerciseFor(steps, 3, 2)?.name).toBe("Press");
    expect(nextExerciseFor(steps, 7, 1)).toBeNull();
    expect(promptTarget(steps, 3, new Set(), 2)?.exercise.name).toBe("Press");
  });

  it("Prev from the next pair returns to the rest he just left", () => {
    const { steps } = flattenBlocksToSteps(BLOCKS);
    expect(prevCursor(steps, { stepIndex: 4, currentRound: 1 })).toEqual({ stepIndex: 3, currentRound: 2 });
  });

  it("a circuit without min_rest is unchanged: no rest after the last round", () => {
    const { steps } = flattenBlocksToSteps({ ...BLOCKS, min_rest: undefined });
    expect(steps.some((s) => s.minRest || s.runsLastRound)).toBe(false);
    expect(nextCursor(steps, { stepIndex: 2, currentRound: 2 })).toEqual({ stepIndex: 4, currentRound: 1 });
  });
});

describe("skipping one of a pair", () => {
  const at = (s: TimerState, ms: number) => Math.round(selectRemainingSec(s, ms));
  function started(): TimerState {
    return timerReducer(initTimer(flattenBlocksToSteps(BLOCKS)), { type: "START", now_ms: 0 });
  }

  it("rests two minutes, counted from the last set he did", () => {
    let s = timerReducer(started(), { type: "NEXT_STEP", now_ms: 40_000 });          // Squat done
    s = timerReducer(s, { type: "NEXT_STEP", now_ms: 130_000 });                     // rested 90
    s = timerReducer(s, { type: "SKIP_SET", now_ms: 135_000, unpaired_sec: 120 });   // Row skipped
    expect(at(s, 135_000)).toBe(25);                                                 // 95 of 120 gone
    s = timerReducer(s, { type: "NEXT_STEP", now_ms: 160_000 });
    s = timerReducer(s, { type: "NEXT_STEP", now_ms: 200_000 });                     // Squat 2 done
    expect(at(s, 200_000)).toBe(90);                                                 // back to normal
  });

  it("needs no rest when nothing has been lifted yet", () => {
    const s = timerReducer(started(), { type: "SKIP_SET", now_ms: 5_000, unpaired_sec: 120 });
    expect(selectIsHolding(s, 5_000)).toBe(true);
  });

  it("a pause does not count as rest", () => {
    let s = timerReducer(started(), { type: "NEXT_STEP", now_ms: 40_000 });
    s = timerReducer(s, { type: "PAUSE", now_ms: 50_000 });
    s = timerReducer(s, { type: "RESUME", now_ms: 650_000 });
    s = timerReducer(s, { type: "NEXT_STEP", now_ms: 730_000 });
    s = timerReducer(s, { type: "SKIP_SET", now_ms: 730_000, unpaired_sec: 120 });
    expect(at(s, 730_000)).toBe(30);
  });
});

describe("repsDropped", () => {
  const set = (n: number, w: number, r: number) => ({ set_num: n, weight_lbs: w, reps_done: r, rpe_actual: null });
  it("compares the last two sets, and never blames a heavier weight", () => {
    expect(repsDropped([set(1, 900, 12), set(2, 900, 9)])).toBe(3);
    expect(repsDropped([set(1, 900, 12), set(2, 905, 8)])).toBe(0);
    expect(repsDropped([set(1, 900, 12)])).toBe(0);
  });
});

describe("the screen", () => {
  const posts: { exercise?: string; sets: { weight_lbs?: number | null; notes?: string | null }[] }[] = [];
  beforeEach(() => {
    posts.length = 0;
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "performance", "Date"] });
    vi.stubGlobal("fetch", vi.fn(async (_u: unknown, init?: RequestInit) => {
      if (init?.method === "POST") posts.push(JSON.parse(String(init.body)));
      return new Response(JSON.stringify({ days: [], rows: [], inserted: 1, plan_id: null }),
        { status: 200, headers: { "Content-Type": "application/json" } });
    }));
  });
  function Harness() {
    const [sets, setSets] = useState<SessionSets>({});
    return <WorkoutScreen plan={PLAN} sessionSets={sets} serverLoggedCount={{}} lastLogged={{}} hasSummary={false}
      onLoggedSet={(n, s) => setSets((p) => ({ ...p, [n]: [...(p[n] ?? []), s] }))}
      onSummaryLogged={() => {}} onDone={() => {}} onBackToHome={() => {}} />;
  }
  const pass = (sec: number) => act(async () => { await vi.advanceTimersByTimeAsync(sec * 1000); });
  const click = (el: HTMLElement) => act(async () => { fireEvent.click(el); await vi.advanceTimersByTimeAsync(50); });
  const title = () => document.querySelector(".glance-name")?.textContent;

  async function firstRest() {
    render(<Harness />);
    await pass(1);
    await click(screen.getByRole("button", { name: "Set done" }));
  }

  it("holds the next set back until the minimum, then waits for him", async () => {
    await firstRest();
    expect(screen.getByTestId("rest-label").textContent).toBe("Muscle recovering");
    expect(screen.queryByTestId("start-next-set")).toBeNull();
    expect(screen.queryByRole("button", { name: "Skip to next" })).toBeNull();
    await pass(60);
    expect(screen.queryByTestId("start-next-set")).toBeNull();
    await pass(31);
    expect(screen.getByTestId("rest-label").textContent).toBe("Ready when you can say a full sentence");
    await pass(60);
    expect(title()).toBeUndefined();                       // nothing started by itself
    expect(screen.getByTestId("rest-time").textContent).toMatch(/^2:3/);   // counting up
    await click(screen.getByTestId("start-next-set"));
    expect(title()).toBe("Row");
  });

  it("Start early asks once, then goes", async () => {
    await firstRest();
    await click(screen.getByTestId("start-early"));
    expect(title()).toBeUndefined();
    expect(screen.getByTestId("start-early").textContent).toBe("Sure? Start");
    await click(screen.getByTestId("start-early"));
    expect(title()).toBe("Row");
  });

  it("logging works during the minimum, needs a weight, and does not start the next set", async () => {
    await firstRest();
    const log = () => screen.getByRole("button", { name: "Log Squat set 1" }) as HTMLButtonElement;
    expect(log().disabled).toBe(true);
    expect(log().textContent).toBe("Enter the weight to log");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Increase Weight" }), { detail: 0 }); });
    expect(log().disabled).toBe(false);
    await click(log());
    expect(posts).toHaveLength(1);
    expect(posts[0].sets[0].weight_lbs).toBe(5);
    await pass(95);
    expect(title()).toBeUndefined();
    expect(screen.getByTestId("start-next-set").textContent).toBe("Start next set ▶");
  });

  it("no weight has to be said out loud", async () => {
    await firstRest();
    await click(screen.getByTestId("no-weight"));
    await click(screen.getByRole("button", { name: "Log Squat set 1" }));
    expect(posts[0].sets[0].weight_lbs).toBeNull();
    expect(posts[0].sets[0].notes).toBe("no weight");
  });

  it("a skipped set writes nothing and can still be logged", async () => {
    await firstRest();
    await pass(91);
    await click(screen.getByTestId("start-next-set"));
    await click(screen.getByRole("button", { name: "Skip to next" }));
    expect(screen.getByTestId("set-skipped").textContent).toContain("Skipped Row");
    expect(posts).toHaveLength(0);
    await click(screen.getByRole("button", { name: "I did it, log it" }));
    expect(screen.getByRole("button", { name: "Log Row set 1" })).toBeDefined();
  });
});

describe("swapping equipment on Setup", () => {
  const plan = { ...PLAN, blocks: BLOCKS } as Plan;
  it("swaps, and swaps back to exactly the same lift", () => {
    const names = (p: Plan) => (p.blocks as CircuitBlocks).exercises!.map((e) => e.name);
    const once = swapAlt(plan, "Squat");
    expect(names(once)[0]).toBe("Goblet");
    expect((once.blocks as CircuitBlocks).exercises![0].notes).toBe("8-12 reps");
    const back = (swapAlt(once, "Goblet").blocks as CircuitBlocks).exercises![0];
    expect(back).toMatchObject({ name: "Squat", equipment_class: "smith", notes: "8-12 reps; Set the stops" });
  });
  it("offers it only where there is an alternative", () => {
    const onSwap = vi.fn();
    render(<SetupScreen plan={plan} interrupted={false} onStart={() => {}} onSwap={onSwap} />);
    fireEvent.click(screen.getByRole("button", { name: "Use Goblet instead of Squat" }));
    expect(onSwap).toHaveBeenCalledWith("Squat");
    expect(screen.getAllByRole("button", { name: /instead of/ })).toHaveLength(1);
    expect(screen.getAllByText(/8–12 reps/).length).toBeGreaterThan(0);
  });
});
