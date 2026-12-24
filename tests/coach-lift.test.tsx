import { useState } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import WorkoutScreen from "../src/screens/WorkoutScreen";
import SetupScreen from "../src/screens/SetupScreen";
import { speechLog } from "../src/lib/audio";
import type { SessionSets } from "../src/lib/log-state";
import type { LogExerciseIn, Plan } from "../src/lib/types";

// TODAYS-TARGET and COACH on the real screens. Synthetic weights, 500 lb and up.
const ex = (name: string, rest: number) => ({ name, segment: 0, min_rest_sec: rest, rest_after_sec: rest, format: "reps",
  target_reps: 12, rep_low: 8, last_set_rpe: 9, equipment_class: "dumbbell" });
const PLAN = { plan_id: -1, plan_date: "2031-02-03", phase: 2, week_num: 1, session_type: "strength_fb_a", target_rpe: 8,
  est_duration_min: 43, is_skipped: false, blocks: { type: "circuit", display_name: "Full Body A", rounds: 2, min_rest: true,
    warmup_stages: [{ name: "Upright bike", duration_sec: 60, note: "Easy" }, { name: "Press", duration_sec: 60, note: "One light set" }],
    load_config: { dumbbell: { mode: "total", step: 10, min: 500, max: 900 } },
    segments: [{ title: "Pair 1", rounds: 2, rest_between_rounds_sec: 60 }],
    exercises: [ex("Press", 60), ex("Row", 60)] } } as unknown as Plan;
const set = (weight_lbs: number, reps_done: number, rpe_actual: number) => ({ weight_lbs, reps_done, rpe_actual });
const LAST = { Press: { exercise: "Press", plan_date: "2031-01-31", ...set(600, 12, 8), sets: [set(600, 12, 8), set(600, 12, 8)] } };
let posts: LogExerciseIn[] = [];
beforeEach(() => {
  posts = []; speechLog.length = 0;
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "performance", "Date",
                              "requestAnimationFrame", "cancelAnimationFrame"] });
  vi.stubGlobal("fetch", vi.fn(async (u: unknown, init?: RequestInit) => {
    if (init?.method === "POST") posts.push(JSON.parse(String(init.body)));
    const body = String(u).includes("last_logged") ? { by_exercise: LAST } : { days: [], rows: [], inserted: 1 };
    return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
  }));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const tap = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const lastTile = () => screen.getByTestId("tile-last").textContent;

function Host() {
  const [sets, setSets] = useState<SessionSets>({});
  return <WorkoutScreen plan={PLAN} sessionSets={sets} serverLoggedCount={{}} lastLogged={LAST as never} hasSummary={false}
    onLoggedSet={(n, s) => setSets((c) => ({ ...c, [n]: [...(c[n] ?? []), s] }))}
    onSummaryLogged={() => {}} onDone={() => {}} onBackToHome={() => {}} />;
}

describe("a Full Body lift, start to last set", () => {
  it("says the weight, opens the card on it, calls out an easy set, and raises the next one", async () => {
    render(<Host />);
    await wait(300);
    tap("Skip to next");                                             // bike -> the light set
    await wait(300);
    expect(speechLog.join(" ")).toMatch(/Press next\. Last time, 600 for 12, 2 left\. Today, 610 for 11\./);
    tap("Skip to next");
    await wait(300);
    expect(screen.getByTestId("tile-last-label").textContent).toBe("Shoot for");
    expect(lastTile()).toContain("610");
    expect(screen.getByTestId("tile-last-sub").textContent).toBe("Last 600 ×12 · RPE 8");
    expect(screen.getByTestId("tile-reps").textContent).toContain("11");
    tap("Set done");
    await wait(300);
    tap("4 or more left");
    tap("Log Press set 1");
    await wait(300);
    expect(posts[0].sets[0]).toMatchObject({ weight_lbs: 610, reps_done: 11, rpe_actual: 6 });
    expect(screen.getByTestId("coach-word")).toBeDefined();
    // Row has no history: it says so and offers no number.
    expect(speechLog.join(" ")).toContain("Row next. 12 reps.");
    await wait(61_000);
    fireEvent.click(screen.getByTestId("start-next-set"));
    await wait(300);
    tap("Set done");
    await wait(300);
    expect(screen.getByRole("button", { name: "Log Row set 1" }).textContent).toBe("Enter the weight to log");
    expect(screen.getByTestId("tile-last").textContent).toContain("620");      // 610 with 4+ left
    await wait(61_000);
    fireEvent.click(screen.getByTestId("start-next-set"));
    await wait(300);
    expect(screen.getByTestId("coach-line").textContent).toBe("Last set. Every good rep until 1 is left.");
    expect(screen.getByTestId("tile-rpe").textContent).toContain("9");
  });
});

describe("leaving the app with a target on the card", () => {
  let vis = "visible";
  const go = (v: string) => act(async () => { vis = v; document.dispatchEvent(new Event("visibilitychange")); });
  beforeEach(() => { vis = "visible"; Object.defineProperty(document, "visibilityState", { configurable: true, get: () => vis }); });
  afterEach(() => { delete (document as unknown as Record<string, unknown>).visibilityState; });
  it("keeps the weight he typed over it, and the target on the screen", async () => {
    render(<Host />);
    await wait(300);
    tap("Skip to next"); await wait(300); tap("Skip to next"); await wait(300);
    const shown = lastTile();
    await go("hidden"); await wait(600_000); await go("visible"); await wait(300);
    expect(lastTile()).toBe(shown);                                 // same target, same set
    tap("Set done"); await wait(300);
    const plus = screen.getByRole("button", { name: "Increase Weight" });
    fireEvent.pointerDown(plus, { button: 0 }); fireEvent.pointerUp(plus);
    tap("2 left");
    const label = screen.getByRole("button", { name: "Log Press set 1" }).textContent;
    expect(label).toContain("620lb");                               // 610 told, 620 lifted
    await go("hidden"); await wait(600_000); await go("visible"); await wait(300);
    expect(screen.getByRole("button", { name: "Log Press set 1" }).textContent).toBe(label);
    tap("Log Press set 1"); await wait(300);
    expect(posts[0].sets[0]).toMatchObject({ weight_lbs: 620, reps_done: 11, rpe_actual: 8 });
  });
});

describe("Setup", () => {
  it("lists each opening weight and one order for the day", async () => {
    render(<SetupScreen plan={PLAN} interrupted={false} onStart={() => {}} />);
    await wait(50);
    expect(screen.getAllByTestId("setup-target").map((e) => e.textContent)).toEqual([" · 610 lb × 11", " · first time, pick a weight"]);
    expect(screen.getByTestId("setup-order").textContent).toContain("Press: 610 lb × 11.");
  });
  it("shows no weights when the history can't be read", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("no", { status: 500 })));
    render(<SetupScreen plan={PLAN} interrupted={false} onStart={() => {}} />);
    await wait(50);
    expect(screen.queryByTestId("setup-target")).toBeNull();
    expect(screen.queryByTestId("setup-order")).toBeNull();
  });
});
