import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import WorkoutScreen from "../src/screens/WorkoutScreen";
import DoneScreen from "../src/screens/DoneScreen";
import { flattenBlocksToSteps } from "../src/lib/steps";
import * as audio from "../src/lib/audio";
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

const names = () => posts.map((p) => p.exercise);
const swipeRight = (el: Element) => {
  // jsdom has no PointerEvent, so the coordinates go on by hand.
  const fire = (type: string, x: number, t: number) => {
    const e = new Event(type, { bubbles: true });
    Object.assign(e, { clientX: x, clientY: 0, pointerId: 1 });
    Object.defineProperty(e, "timeStamp", { value: t });
    fireEvent(el, e);
  };
  fire("pointerdown", 0, 0); fire("pointerup", 200, 100);
};

describe("a move is logged once, whatever he did before finishing it", () => {
  it("swiping back on the first move, where there is nothing to go back to, does not lose it", async () => {
    render(<Host onDone={vi.fn()} />);
    await wait(300);
    swipeRight(screen.getByText("Cat-cow", { selector: ".glance-name" }));
    await wait(300);
    fireEvent.click(screen.getByRole("button", { name: "Set done" }));
    await wait(500);
    expect(names()).toEqual(["Cat-cow"]);
  });

  it("restarting on the first move does not lose it", async () => {
    render(<Host onDone={vi.fn()} />);
    await wait(300);
    fireEvent.click(screen.getByRole("button", { name: /More/ }));
    fireEvent.click(screen.getByRole("button", { name: /Restart workout/i }));
    await wait(300);
    const yes = screen.queryByRole("button", { name: /^(Yes|Restart)/i });
    if (yes) fireEvent.click(yes);
    await wait(300);
    fireEvent.click(screen.getByRole("button", { name: "Set done" }));
    await wait(500);
    expect(names()).toEqual(["Cat-cow"]);
  });

  it("picking up a session part-way logs nothing for the jump", async () => {
    const plan = { ...PLAN, session_type: "core", blocks: { ...PLAN.blocks, rounds: 2 } } as unknown as Plan;
    const ui = (h: boolean, n: Record<string, number>) => <WorkoutScreen plan={plan} sessionSets={{}} serverLoggedCount={n} lastLogged={{}}
      hasSummary={false} hydrated={h} onLoggedSet={() => {}} onSummaryLogged={() => {}} onDone={() => {}} onBackToHome={() => {}} />;
    const r = render(ui(false, {}));
    await wait(300);
    r.rerender(ui(true, { "Cat-cow": 1 }));
    await wait(500);
    expect(screen.getByText("Ankle rocks", { selector: ".glance-name" })).toBeDefined();
    expect(names()).toEqual([]);
  });
  it("a pause, or the app in the background, logs a hold once", async () => {
    render(<Host onDone={vi.fn()} />);
    await wait(300);
    for (const b of ["Set done", "Set done"]) { fireEvent.click(screen.getByRole("button", { name: b })); await wait(5_600); }
    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    document.dispatchEvent(new Event("visibilitychange"));
    await wait(60_000);
    expect(names()).toEqual(["Cat-cow", "Ankle rocks"]);
    fireEvent.click(screen.getByRole("button", { name: "Resume" }));
    await wait(25_000);
    expect(names()).toEqual(["Cat-cow", "Ankle rocks", "Child's pose"]);
  });
});

describe("leaving the app", () => {
  let vis = "visible";
  const go = (v: string) => act(async () => { vis = v; document.dispatchEvent(new Event("visibilitychange")); });
  beforeEach(() => {
    vis = "visible";
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => vis });
  });
  afterEach(() => { delete (document as unknown as Record<string, unknown>).visibilityState; });
  const toHold = async () => {
    for (const b of ["Set done", "Set done"]) { fireEvent.click(screen.getByRole("button", { name: b })); await wait(5_600); }
  };

  it("holds the clock, does not finish a hold for him, and carries on when he is back", async () => {
    render(<Host onDone={vi.fn()} />);
    await wait(300);
    await toHold();
    await go("hidden");
    await wait(60_000);
    expect(names().filter(Boolean)).toEqual(["Cat-cow", "Ankle rocks"]);
    await go("visible");
    expect(screen.queryByText("Paused")).toBeNull();
    await wait(25_000);
    expect(names().filter(Boolean)).toEqual(["Cat-cow", "Ankle rocks", "Child's pose"]);
  });

  it("does not undo a pause he chose", async () => {
    render(<Host onDone={vi.fn()} />);
    await wait(300);
    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    await go("hidden");
    await go("visible");
    expect(screen.getByText("Paused")).toBeDefined();
  });

  it("records the session once it is past half, and not before", async () => {
    render(<Host onDone={vi.fn()} />);
    await wait(300);
    fireEvent.click(screen.getByRole("button", { name: "Set done" }));
    await wait(5_600);
    await go("hidden"); await go("visible");
    expect(posts.some((p) => p.log_type === "session_summary")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Set done" }));
    await wait(500);
    await go("hidden"); await go("visible"); await go("hidden");
    expect(posts.filter((p) => p.log_type === "session_summary").map((p) => p.notes)).toEqual(
      [expect.stringMatching(/^mobility: 2 of 3 moves done, 0 min$/)]);
  });

  const LIFT = (min_rest: boolean) => ({ ...PLAN, session_type: "strength_a", blocks: { ...PLAN.blocks, min_rest,
    exercises: [{ name: "Goblet squat", format: "reps", target_reps: 12, target_load_lbs: 20, rest_after_sec: 60, sets: 2, notes: "" },
      { name: "Leg press", format: "reps", target_reps: 12, target_load_lbs: 40, rest_after_sec: 60, notes: "" }] } }) as unknown as Plan;
  const lift = (min_rest: boolean) => render(<WorkoutScreen plan={LIFT(min_rest)} sessionSets={{}} serverLoggedCount={{}} lastLogged={{}}
    hasSummary={false} onLoggedSet={() => {}} onSummaryLogged={() => {}} onDone={() => {}} onBackToHome={() => {}} />);

  it("keeps the set he is entering, and sounds the end of a rest once", async () => {
    const beep = vi.spyOn(audio, "beepEndOfRest").mockImplementation(() => {});
    lift(false);
    await wait(300);
    fireEvent.click(screen.getByRole("button", { name: "Set done" }));
    await wait(500);
    const card = screen.getByTestId("inline-logger");
    await go("hidden"); await wait(30_000); await go("visible");
    expect(screen.getByTestId("inline-logger")).toBe(card);           // the same card, with what he typed
    await wait(61_000);
    const beeps = beep.mock.calls.length;
    expect(beeps).toBeGreaterThan(0);
    await go("hidden"); await wait(5_000); await go("visible"); await wait(500);
    expect(beep.mock.calls.length).toBe(beeps);
    expect(screen.getByTestId("inline-logger")).toBe(card);
    beep.mockRestore();
  });

  it("a minimum rest waits for him, and is still locked when he is back", async () => {
    lift(true);
    await wait(300);
    fireEvent.click(screen.getByRole("button", { name: "Set done" }));
    await wait(20_500);
    const left = screen.getByTestId("rest-time").textContent;
    await go("hidden"); await wait(120_000); await go("visible");
    expect(screen.getByTestId("rest-time").textContent).toBe(left);
    expect(screen.queryByTestId("start-next-set")).toBeNull();
    await wait(41_000);
    expect(screen.getByTestId("start-next-set")).toBeDefined();
  });

  it("the last move, left half way, is logged once when it ends, and then the session", async () => {
    const onDone = vi.fn();
    render(<Host onDone={onDone} />);
    await wait(300);
    await toHold();
    await wait(10_000);
    await go("hidden"); await wait(60_000); await go("visible"); await go("hidden"); await go("visible");
    expect(onDone).not.toHaveBeenCalled();
    await wait(11_000);
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(names().filter(Boolean)).toEqual(["Cat-cow", "Ankle rocks", "Child's pose"]);
    expect(posts.filter((p) => p.log_type === "session_summary")).toHaveLength(1);
  });

  it("a lifting rest waits too", async () => {
    const plan = { ...PLAN, session_type: "strength_a", blocks: { ...PLAN.blocks, warmup_min: undefined } } as unknown as Plan;
    render(<WorkoutScreen plan={plan} sessionSets={{}} serverLoggedCount={{}} lastLogged={{}} hasSummary={false}
      onLoggedSet={() => {}} onSummaryLogged={() => {}} onDone={() => {}} onBackToHome={() => {}} />);
    await wait(300);
    await go("hidden");
    await wait(1000);
    expect(screen.getByText("Paused")).toBeDefined();
    await go("visible");
    expect(screen.queryByText("Paused")).toBeNull();
  });
});

describe("the end of mobility or core", () => {
  const done = (id: number, n: Record<string, number>, onBack = vi.fn()) => {
    render(<DoneScreen plan={{ ...PLAN, plan_id: id }} total_elapsed_sec={260} sessionSets={{}} serverLoggedCount={n}
      lastLogged={{}} hasSummary={false} onLoggedSet={() => {}} onSummaryLogged={() => {}} onBack={onBack} />);
    return onBack;
  };
  it("records itself, asks for no effort score, and End just leaves", async () => {
    const onBack = done(9101, { "Cat-cow": 1, "Ankle rocks": 1 });
    await wait(10);
    expect(screen.queryByText(/RPE/)).toBeNull();
    expect(screen.getByText("2 of 3 moves done.")).toBeDefined();
    expect(screen.getByText("Counts as done.")).toBeDefined();
    expect(posts.map((p) => [p.log_type, p.notes])).toEqual([["session_summary", "mobility: 2 of 3 moves done, 4 min"]]);
    fireEvent.click(screen.getByRole("button", { name: "End workout" }));
    await wait(10);
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(posts).toHaveLength(1);
    cleanup();
    done(9101, { "Cat-cow": 1, "Ankle rocks": 1 });        // back to the same screen
    await wait(10);
    expect(posts).toHaveLength(1);
  });
  it("a second session the same day, ended at the same count, is recorded too", async () => {
    for (const n of [1, 2]) {
      render(<Host onDone={vi.fn()} />);
      await wait(300);
      cleanup();
      done(9001, { "Cat-cow": 1, "Ankle rocks": 1 });
      await wait(10);
      expect(posts.filter((p) => p.log_type === "session_summary")).toHaveLength(n);
      cleanup();
    }
  });
  it("under half says what it takes; nothing done saves nothing", async () => {
    done(9102, { "Cat-cow": 1 });
    await wait(10);
    expect(screen.getByText(/takes 2 moves to count/)).toBeDefined();
    expect(screen.getByText("Ended early")).toBeDefined();
    cleanup(); posts = [];
    const onBack = done(9103, {});
    fireEvent.click(screen.getByRole("button", { name: "End workout" }));
    await wait(10);
    expect(onBack).toHaveBeenCalled();
    expect(posts).toEqual([]);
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
