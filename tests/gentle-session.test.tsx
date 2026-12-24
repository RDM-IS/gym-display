import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import WorkoutScreen from "../src/screens/WorkoutScreen";
import { flattenBlocksToSteps } from "../src/lib/steps";
import { summaryLine } from "../src/lib/row-circuit";
import type { LogExerciseIn, Plan } from "../src/lib/types";
import type { SessionSets } from "../src/lib/log-state";

const PLAN = { plan_id: 9001, plan_date: "2031-01-07", phase: 1, week_num: 1, session_type: "mobility", target_rpe: 2,
  est_duration_min: 5, is_skipped: false, blocks: { type: "circuit", display_name: "Mobility", rounds: 1, rest_between_rounds_sec: 0,
    exercises: [{ name: "Cat-cow", format: "reps", target_reps: 10, rest_after_sec: 5, notes: "" },
      { name: "Ankle rocks", format: "reps", target_reps: 7, rest_after_sec: 5, notes: "each side" },
      { name: "Child's pose", format: "duration", duration_sec: 20, rest_after_sec: 0, notes: "" }] } } as unknown as Plan;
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

function Host({ onDone }: { onDone: () => void }) {
  const [sets, setSets] = useState<SessionSets>({});
  return <WorkoutScreen plan={PLAN} sessionSets={sets} serverLoggedCount={{}} lastLogged={{}} hasSummary={false}
    onLoggedSet={(n, s) => setSets((c) => ({ ...c, [n]: [...(c[n] ?? []), s] }))}
    onSummaryLogged={() => {}} onDone={onDone} onBackToHome={() => {}} />;
}
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

describe("mobility logs itself", () => {
  it("Set done and a finished hold are logged once each; Skip is not; nothing asks for an effort score", async () => {
    const onDone = vi.fn();
    render(<Host onDone={onDone} />);
    await wait(300);
    fireEvent.click(screen.getByRole("button", { name: "Set done" }));
    await wait(500);
    expect(screen.queryByTestId("inline-logger")).toBeNull();
    expect(screen.getByText("Ankle rocks", { selector: ".glance-name" })).toBeDefined();   // what's next
    await wait(5_500);                                                                      // the rest ends itself
    fireEvent.click(screen.getByRole("button", { name: "Skip to next" }));
    await wait(5_500);
    await wait(21_000);
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(posts.map((p) => [p.exercise, p.sets[0].reps_done, p.sets[0].duration_sec])).toEqual(
      [["Cat-cow", 10, null], ["Child's pose", null, 20]]);
  });
});

describe("a warm-up in stages", () => {
  it("is one step per thing, and the text line when there are none", () => {
    const base = { ...PLAN.blocks, warmup: "8 min: ride, then floor" };
    const warm = (b: unknown) => flattenBlocksToSteps(b as never).steps.filter((s) => s.kind === "warmup").map((s) => [s.label, s.duration_sec, s.note]);
    expect(warm({ ...base, warmup_stages: [{ name: "Upright bike", duration_sec: 300, note: "Easy" },
      { name: "Thread the needle", duration_sec: 180, note: "" }] }))
      .toEqual([["Upright bike", 300, "Easy"], ["Thread the needle", 180, undefined]]);
    expect(warm(base)).toEqual([["8 min: ride, then floor", 480, undefined]]);
  });
});

describe("units", () => {
  it("a ladder's summary says its own unit", () => {
    const o = { rounds: [{ round: 1, work_sec: 240, spm: 115 }, { round: 2, work_sec: 240, spm: 120 }] } as never;
    expect(summaryLine(o, "bpm")).toBe("115/120 bpm · 4:00");
    expect(summaryLine(o, "spm")).toContain("spm");
  });
});
