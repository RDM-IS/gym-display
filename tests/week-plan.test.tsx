import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import LibraryScreen from "../src/screens/LibraryScreen";
import SprintsScreen from "../src/screens/SprintsScreen";
import SteadyScreen from "../src/screens/SteadyScreen";
import { buildTimeline, plannedSec } from "../src/lib/row-circuit";
import { cleanSprints, DEFAULT_SPRINTS, openingSprints, SHORT_SPRINTS, sprintPrescription, sprintTotalSec,
         steadyPlan } from "../src/lib/sprints";
import { flattenBlocksToSteps } from "../src/lib/steps";
import { moveLift } from "../src/lib/week-program";
import type { LogExerciseIn } from "../src/lib/types";

afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); localStorage.clear(); });
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { "Content-Type": "application/json" } });

const FB = (key: string) => ({ session_type: "strength_fb_a", display_name: `FB ${key}`, week_num: 1, phase: 1,
  target_rpe: 8, target_hr_zone: null, est_duration_min: 43, blocks: { type: "circuit", rounds: 1, exercises: [], location_key: key } });
const LIB = { available: true, today: "2031-01-08", generated_on: "2031-01-08", stale: false, makeup: null,
  week_num: 1, today_location_key: "msp_home",
  locations: [{ key: "msp_home", display: "home", sessions: [] }, { key: "office", display: "office gym", sessions: [FB("office")] }] };
const SPRINT = { type: "sprints", rounds: 5, hard_sec: 120, easy_sec: 120, hard_rate: 28, easy_rate: 18 };
const item = (kind: string, title: string, start: unknown, done = false) =>
  ({ kind, slot: "Morning", title, detail: "d", room: "Home", start, done });
const WEEK = { available: true, starts_on: "2031-01-06", started: true, light: false, days: [
  { date: "2031-01-07", is_today: false, items: [item("mobility_core", "Mobility + core", { type: "session", session_type: "nope", location_key: "office" })] },
  { date: "2031-01-08", is_today: true, items: [item("sprints", "Row sprints", SPRINT),
    item("lift", "Full Body A", { type: "session", session_type: "strength_fb_a", location_key: "office" })] }] };

function stub(week: unknown, status = 200) {
  vi.stubGlobal("fetch", vi.fn(async (u: string) => (String(u).includes("week-program") ? json(week, status)
    : String(u).includes("strength-next") ? json({ available: true, session_type: "strength_fb_a", after: null })
    : String(u).includes("recommend") ? json({ available: false }) : json(LIB))));
}

describe("the plan card", () => {
  it("starts today's lift in the plan's room, not the room on the chip", async () => {
    stub(WEEK);
    const onLaunch = vi.fn(), onOpenCardio = vi.fn();
    render(<LibraryScreen onLaunch={onLaunch} onOpenCardio={onOpenCardio} />);
    fireEvent.click(await screen.findByRole("button", { name: "Start Full Body A" }));
    expect(onLaunch.mock.calls[0][0].blocks.location_key).toBe("office");
    fireEvent.click(screen.getByRole("button", { name: "Start Row sprints" }));
    expect(onOpenCardio).toHaveBeenCalledWith(SPRINT);
  });

  it("shows the week on a tap, with no button for a session it can't start", async () => {
    stub(WEEK);
    render(<LibraryScreen onLaunch={() => {}} />);
    fireEvent.click(await screen.findByTestId("wp-toggle"));
    expect(screen.getByText("Mobility + core")).toBeDefined();
    expect(screen.queryByRole("button", { name: "Start Mobility + core" })).toBeNull();
  });

  it("a finished session is ticked, with no button to do it again", async () => {
    stub({ ...WEEK, days: [{ date: "2031-01-08", is_today: true, items: [item("sprints", "Row sprints", SPRINT, true)] }] });
    render(<LibraryScreen onLaunch={() => {}} onOpenCardio={() => {}} />);
    expect((await screen.findByTestId("wp-sprints")).textContent).toContain("✓");
    expect(screen.queryByRole("button", { name: "Start Row sprints" })).toBeNull();
  });

  it("before the start it says when", async () => {
    stub({ ...WEEK, started: false, days: WEEK.days.map((d) => ({ ...d, is_today: false })) });
    render(<LibraryScreen onLaunch={() => {}} />);
    expect((await screen.findByTestId("wp-starts")).textContent).toContain("Monday, January 6");
  });

  it("a reason is shown; an older server shows nothing", async () => {
    stub({ available: false, reason: "Don't know where you are this week." });
    render(<LibraryScreen onLaunch={() => {}} />);
    expect((await screen.findByTestId("week-plan-off")).textContent).toContain("where you are");
    cleanup();
    stub({ detail: "Not Found" }, 404);
    render(<LibraryScreen onLaunch={() => {}} />);
    await waitFor(() => screen.getByTestId("quick-start"));
    expect(screen.queryByTestId("week-plan")).toBeNull();
  });
});

describe("sprints", () => {
  const line = (p = DEFAULT_SPRINTS) => buildTimeline(sprintPrescription(p), "repeat", "easy");

  it("warms up, alternates, and cools down straight after the last one", () => {
    const two = line({ ...DEFAULT_SPRINTS, rounds: 2 });
    expect(two.map((i) => [i.kind, i.sec, i.spm])).toEqual([
      ["get_set", 10, null], ["rest", 300, 18], ["row", 120, 28], ["rest", 120, 18], ["row", 120, 28],
      ["cooldown", 180, 18], ["record", null, null]]);
  });

  it("the total on the screen is the time it takes", () => {
    for (const p of [DEFAULT_SPRINTS, SHORT_SPRINTS]) expect(plannedSec(line(p)) - 10).toBe(sprintTotalSec(p));
    expect(sprintTotalSec(SHORT_SPRINTS)).toBe(45 * 60);
  });

  it("opens on the plan's times and his own last paces for that length", () => {
    const last = { ...DEFAULT_SPRINTS, hard_rate: 31, easy_rate: 20 };
    expect(openingSprints(DEFAULT_SPRINTS, last)).toMatchObject({ hard_rate: 31, easy_rate: 20, rounds: 5 });
    expect(openingSprints({ ...DEFAULT_SPRINTS, hard_sec: 180, hard_rate: 27 }, last).hard_rate).toBe(27);
    expect(openingSprints(null, last)).toEqual(last);
  });

  it("keeps settings in range", () => {
    expect(cleanSprints({ hard_rate: 99, easy_rate: 2, rounds: 0, hard_sec: NaN })).toEqual(
      { rounds: 1, hard_sec: 120, easy_sec: 120, hard_rate: 40, easy_rate: 14 });
  });

  describe("on the screen", () => {
    const posts: LogExerciseIn[] = [];
    beforeEach(() => {
      posts.length = 0;
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "performance", "Date"] });
      vi.stubGlobal("fetch", vi.fn(async (_u: unknown, init?: RequestInit) => {
        if (init?.method === "POST") posts.push(JSON.parse(String(init.body)));
        return json({ rows: [], inserted: 1, plan_id: null });
      }));
    });

    it("logs only the finished sprints, under their own name", async () => {
      render(<SprintsScreen plan={{ ...DEFAULT_SPRINTS, rounds: 2 }} />);
      fireEvent.click(screen.getByRole("button", { name: "Increase Sprint pace" }), { detail: 0 });
      await act(async () => { fireEvent.click(screen.getByTestId("sprints-start")); });
      await act(async () => { await vi.advanceTimersByTimeAsync((10 + 300 + 120 + 30) * 1000); });
      expect(screen.getByTestId("rc-name").textContent).toBe("Recover at 18");
      await act(async () => { fireEvent.click(screen.getByTestId("rc-end-early")); });
      await act(async () => { fireEvent.click(screen.getByTestId("rc-save-final")); await vi.advanceTimersByTimeAsync(500); });
      const rows = posts.filter((p) => p.log_type === "cardio_block");
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ adhoc_session_type: "row_sprints", exercise: "Row sprints", modality: "row" });
      expect(rows[0].sets[0]).toMatchObject({ stroke_rate: 29, target_spm: 29, target_sec: 120, duration_sec: 120 });
      expect(posts.filter((p) => p.log_type === "session_summary")).toHaveLength(1);
      expect(JSON.parse(localStorage.getItem("gym_sprints_last")!).hard_rate).toBe(29);
    });
  });
});

describe("steady", () => {
  it("is one step at one pace, on the machine he picked", () => {
    const p = steadyPlan("treadmill", 40, "2031-01-11");
    const { steps } = flattenBlocksToSteps(p.blocks);
    expect(steps.map((s) => s.duration_sec)).toEqual([2400]);
    expect(p.blocks).toMatchObject({ display_name: "Incline walk", cardio: { modality: "treadmill" } });
  });
  it("opens on the plan's machine and starts what is shown", () => {
    const onStart = vi.fn();
    render(<SteadyScreen minutes={40} machine="treadmill" today="2031-01-11" onStart={onStart} />);
    fireEvent.click(screen.getByRole("button", { name: "Row" }));
    fireEvent.click(screen.getByTestId("steady-start"));
    expect(onStart.mock.calls[0][0].blocks).toMatchObject({ display_name: "Easy row", duration_min: 40 });
  });
});

describe("one owner for button chips", () => {
  it("only logger.css styles a bare .chip", async () => {
    // prep.css and status2.css each had one, and both load after logger.css.
    const { readdirSync, readFileSync } = await import("node:fs");
    const bare = readdirSync("src/styles").filter((f) =>
      /(^|\n|,)\s*\.chip\s*[,{]/.test(readFileSync(`src/styles/${f}`, "utf8")));
    expect(bare).toEqual(["logger.css"]);
  });
});

describe("where he lifts today", () => {
  const RFD = { key: "richfield", display: "Richfield gym", sessions: [FB("richfield")] };
  const serve = (week: () => Response) => vi.stubGlobal("fetch", vi.fn(async (u: unknown) => {
    const url = String(u);
    if (url.includes("week-program")) return week();
    if (url.includes("library")) return json({ ...LIB, locations: [...LIB.locations, RFD] });
    return json({}, 404);
  }));
  const friday = (done: boolean) => json({ ...WEEK, days: [{ date: "2031-01-08", is_today: true, items: [
    { ...item("lift", "Full Body A", { type: "session", session_type: "strength_fb_a", location_key: "richfield" }, done) }] }] });

  it("opens on Richfield for a Wisconsin Friday lift, and lets him change it", async () => {
    serve(() => friday(false));
    render(<LibraryScreen onLaunch={() => {}} />);
    const chip = await screen.findByRole("button", { name: "Change location for this session" });
    await waitFor(() => expect(chip.textContent).toContain("Richfield gym · today"));
    expect(screen.getByTestId("wheel").textContent).toContain("Strength");
    fireEvent.click(chip);
    fireEvent.click(screen.getByRole("button", { name: "home" }));
    expect(chip.textContent).toContain("home · this session only");
  });
  it("today's lift follows the room he picks", async () => {
    serve(() => friday(false));
    const base = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (u, i) =>
      String(u).includes("strength-next") ? json({ available: true, session_type: "strength_fb_a", label: "A" }) : base(u, i));
    const onLaunch = vi.fn();
    render(<LibraryScreen onLaunch={onLaunch} />);
    const chip = await screen.findByRole("button", { name: "Change location for this session" });
    await waitFor(() => expect(chip.textContent).toContain("Richfield"));
    fireEvent.click(chip);
    fireEvent.click(screen.getByRole("button", { name: "office gym" }));
    await waitFor(() => expect(screen.getByTestId("wp-lift").textContent).toContain("office gym"));
    fireEvent.click(screen.getByRole("button", { name: "Start Full Body A" }));
    expect(onLaunch.mock.calls[0][0].blocks.location_key).toBe("office");
  });
  it("a home Monday becomes the next Full Body at the office, and back", () => {
    const w = { ...WEEK, days: [{ date: "2031-01-08", is_today: true, items: [
      item("lift", "Bodyweight circuit", { type: "session", session_type: "strength_bw", location_key: "msp_home" })] }] } as never;
    const room = (key: string, ...t: string[]) => ({ key, display: key, sessions: t.map((x) => ({ session_type: x })) }) as never;
    const lift = (r: never) => { const m = moveLift(w, r, "strength_fb_b"); return m?.available ? m.days[0].items[0] : null; };
    expect(lift(room("office", "strength_fb_b", "strength_bw"))!.title).toBe("Full Body B");
    expect(lift(room("msp_home", "strength_bw"))!.title).toBe("Bodyweight circuit");
    expect(lift(room("bare"))!.start).toMatchObject({ location_key: "msp_home" });
  });
  it("goes back to the day's own room once the lift is done", async () => {
    serve(() => friday(true));
    render(<LibraryScreen onLaunch={() => {}} />);
    await screen.findByTestId("week-plan");
    expect(screen.getByRole("button", { name: "Change location for this session" }).textContent).toContain("home · today");
  });
  it("a failed read says so; a server without the plan says nothing", async () => {
    serve(() => json({}, 500));
    render(<LibraryScreen onLaunch={() => {}} />);
    expect((await screen.findByTestId("week-plan-off")).textContent).toContain("Couldn't load your plan");
    cleanup();
    serve(() => json({}, 404));
    render(<LibraryScreen onLaunch={() => {}} />);
    await screen.findByTestId("wheel");
    expect(screen.queryByTestId("week-plan-off")).toBeNull();
  });
});
