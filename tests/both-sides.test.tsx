import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import WorkoutScreen from "../src/screens/WorkoutScreen";
import { heldSec, sideNow } from "../src/lib/sides";
import * as audio from "../src/lib/audio";
import { flattenBlocksToSteps } from "../src/lib/steps";
import { exercisePlanLine } from "../src/components/PlanDayDetail";
import SetupScreen from "../src/screens/SetupScreen";
import { roundLogs, type RcItem, type RcState } from "../src/lib/row-circuit";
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

  it("pausing in the swap says so, and picks up in the swap", async () => {
    render(<WorkoutScreen plan={PLAN} sessionSets={{}} serverLoggedCount={{}} lastLogged={{}} hasSummary={false}
      onLoggedSet={() => {}} onSummaryLogged={() => {}} onDone={() => {}} onBackToHome={() => {}} />);
    await wait(23_000);
    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    await wait(60_000);
    const card = screen.getByTestId("switch-sides");
    // Both cover the stage at the same level, so the later one is on top.
    expect(card.compareDocumentPosition(screen.getByText("Paused")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Resume" }));
    await wait(1_000);
    expect(screen.getByTestId("switch-sides")).toBeDefined();
    await wait(7_000);
    expect(screen.getByText("Second side")).toBeDefined();
    await wait(21_000);
    expect(posts.map((p) => p.sets[0].duration_sec)).toEqual([40]);
  });

  it("resuming never replays a cue or flashes the other side", async () => {
    const said = vi.spyOn(audio, "speak").mockImplementation(() => {});
    render(<WorkoutScreen plan={PLAN} sessionSets={{}} serverLoggedCount={{}} lastLogged={{}} hasSummary={false}
      onLoggedSet={() => {}} onSummaryLogged={() => {}} onDone={() => {}} onBackToHome={() => {}} />);
    const swaps = () => said.mock.calls.filter(([t]) => t === "Switch sides.").length;
    for (const [until, label] of [[23_000, "swap"], [12_000, "Second side"]] as const) {
      await wait(until);
      fireEvent.click(screen.getByRole("button", { name: "Pause" }));
      await wait(15_000);
      fireEvent.click(screen.getByRole("button", { name: "Resume" }));
      if (label === "swap") expect(screen.getByTestId("switch-sides")).toBeDefined();
      else expect(screen.getByText(label)).toBeDefined();
      await wait(300);
      expect(swaps()).toBe(1);
    }
    said.mockRestore();
  });

  it.each([[8_000, "Second side"], [90_000, null]])("away for %i ms from inside the swap: right phase, one log", async (gone, label) => {
    const onDone = vi.fn();
    render(<WorkoutScreen plan={PLAN} sessionSets={{}} serverLoggedCount={{}} lastLogged={{}} hasSummary={false}
      onLoggedSet={() => {}} onSummaryLogged={() => {}} onDone={onDone} onBackToHome={() => {}} />);
    await wait(23_000);
    expect(screen.getByTestId("switch-sides")).toBeDefined();
    // The iPad stops timers in the background; the clock carries on.
    const real = performance.now.bind(performance);
    const clock = vi.spyOn(performance, "now").mockImplementation(() => real() + gone);
    await wait(500);
    if (label) {
      expect(screen.getByText(label)).toBeDefined();
      expect(onDone).not.toHaveBeenCalled();
    }
    await wait(25_000);
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(posts.map((p) => p.sets[0].duration_sec)).toEqual([40]);
    clock.mockRestore();
  });

  it("leaving the app in the swap holds the swap", async () => {
    let vis = "visible";
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => vis });
    const go = (v: string) => act(async () => { vis = v; document.dispatchEvent(new Event("visibilitychange")); });
    const said = vi.spyOn(audio, "speak").mockImplementation(() => {});
    render(<WorkoutScreen plan={PLAN} sessionSets={{}} serverLoggedCount={{}} lastLogged={{}} hasSummary={false}
      onLoggedSet={() => {}} onSummaryLogged={() => {}} onDone={() => {}} onBackToHome={() => {}} />);
    await wait(23_000);
    await go("hidden"); await wait(60_000); await go("visible");
    expect(screen.getByTestId("switch-sides").textContent).toContain("7");
    await wait(8_000);
    expect(screen.getByText("Second side")).toBeDefined();
    await wait(21_000);
    expect(said.mock.calls.filter(([t]) => t === "Switch sides.")).toHaveLength(1);
    expect(posts.filter((p) => p.log_type === "strength_set").map((p) => p.sets[0].duration_sec)).toEqual([40]);
    said.mockRestore();
    delete (document as unknown as Record<string, unknown>).visibilityState;
  });

  it("the setup list and the day detail say one side", () => {
    render(<SetupScreen {...({ plan: PLAN, onStart: () => {} } as unknown as Parameters<typeof SetupScreen>[0])} />);
    expect(document.body.textContent).toContain("20 sec each side");
    expect(document.body.textContent).not.toContain("50 sec");
    expect(exercisePlanLine({ ...PLANK, notes: null } as never, 2, null)).toBe("2 × 20s each side");
  });

  it("the log panel offers the time held, not the swap", async () => {
    render(<WorkoutScreen plan={PLAN} sessionSets={{}} serverLoggedCount={{}} lastLogged={{}} hasSummary={false}
      onLoggedSet={() => {}} onSummaryLogged={() => {}} onDone={() => {}} onBackToHome={() => {}} />);
    await wait(500);
    fireEvent.click(screen.getByRole("button", { name: /More/ }));
    fireEvent.click(screen.getByRole("button", { name: "Open log panel" }));
    await wait(500);
    const words = document.querySelector(".log-stack")!.textContent;
    expect(words).toContain("40");
    expect(words).not.toContain("50");
  });

  it("the row circuit logs the hold without the swap, however far he got", () => {
    const item = { kind: "station", round: 1, name: "Side plank", sec: 45, side_sec: 20, format: "hold" } as unknown as RcItem;
    const held = (activeMs: number) => roundLogs([item], { windows: [{ start: 0, end: activeMs, activeMs }] } as unknown as RcState, 1,
      { reps: {} } as never, null, {} as never, {} as never)[0].sets[0].duration_sec;
    expect([45_000, 23_000, 12_000].map(held)).toEqual([40, 20, 12]);
  });

  it("works for a warm-up stage", () => {
    const steps = flattenBlocksToSteps({ ...PLAN.blocks, warmup: "1 min", warmup_stages: [
      { name: "Thread the needle", duration_sec: 60, side_sec: 25 }] } as never).steps;
    expect(steps[0]).toMatchObject({ kind: "warmup", side_sec: 25, duration_sec: 60 });
  });
});
