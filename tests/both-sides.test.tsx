import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import WorkoutScreen from "../src/screens/WorkoutScreen";
import { heldSec, sideNow } from "../src/lib/sides";
import { flattenBlocksToSteps } from "../src/lib/steps";
import type { LogExerciseIn, Plan } from "../src/lib/types";

const PLANK = { name: "Side plank", format: "duration", duration_sec: 50, side_sec: 20, rest_after_sec: 0, notes: "20 s each side" };
const PLAN = { plan_id: 9002, plan_date: "2031-01-07", phase: 1, week_num: 1, session_type: "core", target_rpe: 4,
  est_duration_min: 5, is_skipped: false, blocks: { type: "circuit", display_name: "Core", rounds: 1, rest_between_rounds_sec: 0,
    exercises: [PLANK] } } as unknown as Plan;
let posts: LogExerciseIn[] = [];
beforeEach(() => {
  posts = [];
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "performance", "Date",
                              "requestAnimationFrame", "cancelAnimationFrame"] });
  vi.stubGlobal("fetch", vi.fn(async (_u: unknown, init?: RequestInit) => {
    if (init?.method === "POST") posts.push(JSON.parse(String(init.body)));
    return new Response(JSON.stringify({ days: [], rows: [], inserted: 1 }), { status: 200, headers: { "Content-Type": "application/json" } });
  }));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

describe("side, swap, side", () => {
  it("splits the step, and leaves a two-handed move alone", () => {
    const at = (gone: number) => { const s = sideNow(20, 50, 50 - gone)!; return [s.phase, s.left, s.len]; };
    expect(at(0)).toEqual(["first", 20, 20]);
    expect(at(20)).toEqual(["swap", 10, 10]);
    expect(at(29)).toEqual(["swap", 1, 10]);
    expect(at(30)).toEqual(["second", 20, 20]);
    expect(sideNow(null, 40, 10)).toBeNull();
    expect(heldSec({ duration_sec: 50, side_sec: 20 })).toBe(40);   // the swap isn't work
    expect(heldSec({ duration_sec: 40 })).toBe(40);
  });

  it("each side gets its full time on screen, with a swap card between", async () => {
    const onDone = vi.fn();
    render(<WorkoutScreen plan={PLAN} sessionSets={{}} serverLoggedCount={{}} lastLogged={{}} hasSummary={false}
      onLoggedSet={() => {}} onSummaryLogged={() => {}} onDone={onDone} onBackToHome={() => {}} />);
    await wait(500);
    expect(screen.getByText("First side")).toBeDefined();
    expect(screen.getByTestId("glance-time").textContent).toBe("0:20");
    await wait(20_000);
    expect(screen.getByTestId("switch-sides").textContent).toContain("Switch sides");
    await wait(10_000);
    expect(screen.queryByTestId("switch-sides")).toBeNull();
    expect(screen.getByText("Second side")).toBeDefined();
    expect(screen.getByTestId("glance-time").textContent).toBe("0:20");
    await wait(20_000);
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(posts.map((p) => p.sets[0].duration_sec)).toEqual([40]);
  });

  it("works for a warm-up stage", () => {
    const steps = flattenBlocksToSteps({ ...PLAN.blocks, warmup: "1 min", warmup_stages: [
      { name: "Thread the needle", duration_sec: 60, side_sec: 25 }] } as never).steps;
    expect(steps[0]).toMatchObject({ kind: "warmup", side_sec: 25, duration_sec: 60 });
  });
});
