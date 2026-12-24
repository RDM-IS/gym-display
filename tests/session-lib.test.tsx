// SESSION-LIB + ADHOC-LOG — the library screen and ad-hoc logging.
// Synthetic data only (PUBLIC-FIXTURES): 2027 dates, made-up loads.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import LibraryScreen, { planFromLibrary } from "../src/screens/LibraryScreen";
import RestDayScreen from "../src/screens/RestDayScreen";
import { ADHOC_PLAN_ID, adhocState, applyAdhoc, endAdhoc, noteAdhocResponse, startAdhoc } from "../src/lib/adhoc";
import { _resetQueueForTests, submitLog } from "../src/lib/log-queue";
import { pathToRoute, routeToPath } from "../src/lib/routing";
import type { LibraryResponse, LogExerciseIn, Plan } from "../src/lib/types";

const SESSION = {
  session_type: "core", display_name: "Test Core", week_num: 9, phase: 1,
  target_rpe: 6, target_hr_zone: null, est_duration_min: 44,
  blocks: { type: "circuit", rounds: 1, exercises: [] },
};
const LIB: LibraryResponse = {
  available: true, stale: false, today: "2027-03-02", generated_on: "2027-03-02",
  week_num: 9, today_location_key: "office",
  locations: [
    { key: "office", display: "office gym", sessions: [
      SESSION as never,
      { ...SESSION, session_type: "recovery_flow", display_name: "Test Flow",
        blocks: { type: "recovery_flow" } } as never,
    ] },
    { key: "msp_home", display: "home", sessions: [
      { ...SESSION, session_type: "recovery_flow", display_name: "Test Flow",
        blocks: { type: "recovery_flow" } } as never,
    ] },
  ],
};

function stubLibrary(body: unknown) {
  vi.stubGlobal("fetch", vi.fn(async () =>
    new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } })));
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); endAdhoc(); _resetQueueForTests(); });

describe("routing", () => {
  it("has a /library route", () => {
    expect(pathToRoute("/library")).toBe("library");
    expect(routeToPath("library")).toBe("/library");
    expect(pathToRoute("/today")).toBe("today");
  });
});

describe("LibraryScreen", () => {
  it("lists today's location's sessions and launches one", async () => {
    stubLibrary(LIB);
    const onLaunch = vi.fn();
    render(<LibraryScreen onLaunch={onLaunch} />);
    await waitFor(() => expect(screen.getByText("Test Core")).toBeDefined());
    expect(screen.getByText(/office gym · today/)).toBeDefined();
    fireEvent.click(screen.getByText("Test Core"));
    const [plan, type] = onLaunch.mock.calls[0] as [Plan, string];
    expect(type).toBe("core");
    expect(plan.plan_id).toBe(ADHOC_PLAN_ID);
    expect(plan.plan_date).toBe("2027-03-02");
  });

  it("a location override is for this launch and shows only what's there", async () => {
    stubLibrary(LIB);
    render(<LibraryScreen onLaunch={() => {}} />);
    await waitFor(() => screen.getByText("Test Core"));
    fireEvent.click(screen.getByLabelText("Change location for this session"));
    fireEvent.click(screen.getByRole("button", { name: "home" }));
    expect(screen.queryByText("Test Core")).toBeNull();       // absent, not greyed
    // QUICK-START: the recovery flow is the Recovery button now, not a list item.
    expect(screen.getByTestId("quick-recovery")).toBeDefined();
    expect(screen.getByText(/home · this session only/)).toBeDefined();
  });

  it("says why when the library isn't available", async () => {
    stubLibrary({ available: false, reason: "Not built yet." });
    render(<LibraryScreen onLaunch={() => {}} />);
    await waitFor(() => expect(screen.getByText("Not built yet.")).toBeDefined());
  });

  it("flags a stale library", async () => {
    stubLibrary({ ...LIB, stale: true, generated_on: "2027-03-01" });
    render(<LibraryScreen onLaunch={() => {}} />);
    await waitFor(() => expect(screen.getByText(/Built for 2027-03-01 — send "rebuild sessions" to Artemis/)).toBeDefined());
  });
});

describe("ad-hoc logging", () => {
  const body: LogExerciseIn = { plan_id: ADHOC_PLAN_ID, exercise: "Test press", log_type: "strength_set",
    sets: [{ set_num: 1, reps_done: 9, weight_lbs: 11, rpe_actual: 6 }] };

  it("leaves ordinary logs alone", () => {
    expect(applyAdhoc({ ...body, plan_id: 42 })).toEqual({ ...body, plan_id: 42 });
    expect(applyAdhoc(body)).toEqual(body);            // no launch active
  });

  it("sends the session type until the server names a row, then the row", () => {
    startAdhoc("strength_a");
    const first = applyAdhoc(body);
    expect(first.plan_id).toBeUndefined();
    expect(first.adhoc_session_type).toBe("strength_a");
    noteAdhocResponse({ plan_id: 77, inserted: 1, rows: [] });
    expect(applyAdhoc(body).plan_id).toBe(77);
    expect(applyAdhoc(body).adhoc_session_type).toBeUndefined();
  });

  it("stays ad-hoc when the server stored it unattached", () => {
    startAdhoc("core");
    noteAdhocResponse({ plan_id: null, adhoc: true, inserted: 1, rows: [] });
    expect(adhocState()?.planId).toBeNull();
    expect(applyAdhoc(body).adhoc_session_type).toBe("core");
  });

  it("submitLog rewrites the placeholder before it reaches the network", async () => {
    const sent: LogExerciseIn[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_u: RequestInfo | URL, init?: RequestInit) => {
      sent.push(JSON.parse(init!.body as string));
      return new Response(JSON.stringify({ plan_id: 55, inserted: 1, rows: [] }),
        { status: 200, headers: { "Content-Type": "application/json" } });
    }));
    startAdhoc("strength_a");
    await submitLog(body);
    await submitLog(body);
    expect(sent[0].adhoc_session_type).toBe("strength_a");
    expect(sent[0].plan_id).toBeUndefined();
    expect(sent[1].plan_id).toBe(55);
  });
});

describe("RestDayScreen", () => {
  const REST: Plan = {
    plan_id: 9101, plan_date: "2027-03-02", phase: 1, week_num: 9, session_type: "rest",
    target_rpe: 0, est_duration_min: 0, is_skipped: false,
    blocks: { type: "rest", display_name: "Rest" } as never,
  };
  beforeEach(() => stubLibrary({ days: [] }));

  it("offers a session instead of 'Mobility 20 min or full rest'", () => {
    const open = vi.fn();
    render(<RestDayScreen plan={REST} onOpenLibrary={open} />);
    expect(screen.queryByText(/Mobility 20 min/)).toBeNull();
    fireEvent.click(screen.getByText("Start a session"));
    expect(open).toHaveBeenCalled();
  });

  it("has no planned-session builder of its own", () => {
    expect(planFromLibrary(SESSION as never, "2027-03-02").blocks).toBe(SESSION.blocks);
  });
});

describe("makeup (MAKEUP-2)", () => {
  const OFFER = { missed_plan_id: 11, missed_date: "2027-03-09", rest_plan_id: 22,
                  session_type: "strength_b", display_name: "Test B", location_key: "office" };

  it("offers the one not-done session on a rest day and swaps it", async () => {
    const calls: Array<{ url: string; body: unknown }> = [];
    vi.stubGlobal("fetch", vi.fn(async (u: RequestInfo | URL, init?: RequestInit) => {
      const url = String(u);
      if (url.includes("/makeup")) {
        calls.push({ url, body: JSON.parse(init!.body as string) });
        return new Response(JSON.stringify({ ok: true, plan_id: 22 }), { status: 200 });
      }
      return new Response(JSON.stringify({ ...LIB, makeup: { week_start: "2027-03-07",
        not_done: [{ plan_id: 11, plan_date: "2027-03-09", session_type: "strength_b",
                     display_name: "Test B", skipped: false }], offer: OFFER, repeat: false } }),
        { status: 200 });
    }));
    const onMadeUp = vi.fn();
    render(<LibraryScreen onLaunch={() => {}} onMadeUp={onMadeUp} />);
    await waitFor(() => screen.getByText("Make up Test B"));
    fireEvent.click(screen.getByText("Make it up today"));
    await waitFor(() => expect(onMadeUp).toHaveBeenCalled());
    expect(calls[0].body).toEqual({ missed_plan_id: 11, rest_plan_id: 22 });
  });

  it("shows the server's reason when the swap is refused", async () => {
    vi.stubGlobal("fetch", vi.fn(async (u: RequestInfo | URL) => {
      if (String(u).includes("/makeup")) {
        return new Response(JSON.stringify({ detail: { error: "makeup_not_possible",
          reason: "today's morning is no longer an unlogged rest day" } }), { status: 409 });
      }
      return new Response(JSON.stringify({ ...LIB, makeup: { week_start: "2027-03-07",
        not_done: [], offer: OFFER, repeat: false } }), { status: 200 });
    }));
    const onMadeUp = vi.fn();
    render(<LibraryScreen onLaunch={() => {}} onMadeUp={onMadeUp} />);
    await waitFor(() => screen.getByText("Make it up today"));
    fireEvent.click(screen.getByText("Make it up today"));
    await waitFor(() => screen.getByText(/no longer an unlogged rest day/));
    expect(onMadeUp).not.toHaveBeenCalled();
  });

  it("says the week repeats when more than one is not done — and offers nothing", async () => {
    stubLibrary({ ...LIB, makeup: { week_start: "2027-03-07", offer: null, repeat: true,
      not_done: [
        { plan_id: 11, plan_date: "2027-03-08", session_type: "strength_a", display_name: "Test A", skipped: false },
        { plan_id: 12, plan_date: "2027-03-09", session_type: "cardio_z2", display_name: "Test Z2", skipped: true },
      ] } });
    render(<LibraryScreen onLaunch={() => {}} />);
    await waitFor(() => screen.getByText(/The week repeats/));
    expect(screen.queryByText("Make it up today")).toBeNull();
  });
});

describe("day off (PAIN-1, SESSION-OPEN 5a: warns, never hides)", () => {
  it("shows every session under the banner, and still no makeup", async () => {
    stubLibrary({ ...LIB,
      locations: [{ key: "office", display: "office gym", sessions: [
        { ...SESSION } as never,
        { ...SESSION, session_type: "mobility", display_name: "Test Mobility" } as never,
      ] }],
      makeup: { week_start: "2027-03-07", not_done: [], repeat: false,
        offer: { missed_plan_id: 1, missed_date: "2027-03-08", rest_plan_id: 2,
                 session_type: "strength_a", display_name: "Test A" } } });
    render(<LibraryScreen onLaunch={() => {}} dayOff />);
    await waitFor(() => screen.getByText("Test Mobility"));
    expect(screen.getByText("Test Core")).toBeDefined();          // not filtered to mobility
    expect(screen.getByTestId("quick-start")).toBeDefined();      // QuickStart not hidden
    expect(screen.queryByText(/Make up/)).toBeNull();
    expect(screen.getByTestId("day-off-banner").textContent)
      .toBe("Day off from the check-in — gentle mobility suggested.");
  });
});

// ---------------------------------------------------------------------------
// NAMING (Ryan, 2026-09-28): a session name says WHAT, never WHERE.
// ---------------------------------------------------------------------------
describe("no session name carries a location", () => {
  const PLACES = ["Office", "Richfield", "Brown Deer", "MSP"];

  it("the fallback labels name no gym", async () => {
    const src = (await import("../src/lib/format.ts?raw")).default;
    const block = src.slice(src.indexOf("SESSION_LABELS"), src.indexOf("};", src.indexOf("SESSION_LABELS")));
    for (const place of PLACES) {
      expect(block, `${place} is in a session label`).not.toContain(place);
    }
  });
});

describe("Quick start (QUICK-START)", () => {
  const STRENGTH = (t: string) => ({ ...SESSION, session_type: t, display_name: `Test ${t}`,
                                    blocks: { type: "circuit", rounds: 1, exercises: [] } });
  const QLIB: LibraryResponse = {
    ...LIB,
    locations: [
      { key: "office", display: "office gym", sessions: [
        SESSION as never,
        { ...SESSION, session_type: "recovery_flow", display_name: "Test Flow", blocks: { type: "recovery_flow" } } as never,
        { ...SESSION, session_type: "yoga_strength", display_name: "Test Yoga", blocks: { type: "recovery_flow" } } as never,
        STRENGTH("strength_a") as never, STRENGTH("strength_b") as never, STRENGTH("strength_c") as never,
      ] },
      { key: "msp_home", display: "home", sessions: [
        { ...SESSION, session_type: "recovery_flow", display_name: "Test Flow", blocks: { type: "recovery_flow" } } as never,
      ] },
    ],
  };
  function stubBoth(next: unknown) {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      const body = String(url).includes("strength-next") ? next : QLIB;
      return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
    }));
  }

  it("Strength launches the next in rotation for the room picked", async () => {
    stubBoth({ available: true, session_type: "strength_b", after: "strength_a" });
    const onLaunch = vi.fn();
    render(<LibraryScreen onLaunch={onLaunch} onOpenRowLadder={() => {}} onOpenRowCircuit={() => {}}
                          onOpenLadder={() => {}} />);
    await waitFor(() => expect(screen.getByTestId("quick-strength").textContent).toContain("Strength B"));
    fireEvent.click(screen.getByTestId("quick-strength"));
    expect(onLaunch.mock.calls[0][1]).toBe("strength_b");
    // Strength is never in the More list.
    expect(screen.queryByText("Test strength_a")).toBeNull();
  });

  it("a room with no strength has no Strength button, and the cardio buttons are always there", async () => {
    stubBoth({ available: true, session_type: "strength_a", after: null });
    render(<LibraryScreen onLaunch={() => {}} onOpenRowLadder={() => {}} onOpenRowCircuit={() => {}}
                          onOpenLadder={() => {}} />);
    await waitFor(() => screen.getByTestId("quick-start"));
    fireEvent.click(screen.getByLabelText("Change location for this session"));
    fireEvent.click(screen.getByRole("button", { name: "home" }));
    expect(screen.queryByTestId("quick-strength")).toBeNull();
    for (const id of ["quick-row", "quick-row-circuit", "quick-ride", "quick-run", "quick-recovery"]) {
      expect(screen.getByTestId(id), id).toBeDefined();
    }
  });

  it("Full Body A, B and C are all there, with the next one marked", async () => {
    const lib = { ...QLIB, locations: [{ key: "office", display: "office gym", sessions: [
      STRENGTH("strength_fb_a"), STRENGTH("strength_fb_b"), STRENGTH("strength_fb_c"), STRENGTH("strength_full")] }] };
    vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(JSON.stringify(
      String(url).includes("strength-next") ? { available: true, session_type: "strength_fb_b", after: "strength_fb_a" } : lib),
      { status: 200, headers: { "Content-Type": "application/json" } })));
    const onLaunch = vi.fn();
    render(<LibraryScreen onLaunch={onLaunch} />);
    await waitFor(() => expect(screen.getByTestId("quick-strength_fb_b").textContent).toContain("next"));
    expect(screen.getByTestId("quick-strength_fb_a").textContent).not.toContain("next");
    expect(screen.getByTestId("quick-strength_full").textContent).toContain("Circuit A");
    expect(screen.queryByTestId("quick-strength")).toBeNull();
    fireEvent.click(screen.getByTestId("quick-strength_fb_c"));
    expect(onLaunch.mock.calls[0][1]).toBe("strength_fb_c");
  });

  it("Ride and Run open their ladders", async () => {
    stubBoth({ available: true, session_type: "strength_a", after: null });
    const onOpen = vi.fn();
    render(<LibraryScreen onLaunch={() => {}} onOpenLadder={onOpen} />);
    await waitFor(() => screen.getByTestId("quick-ride"));
    fireEvent.click(screen.getByTestId("quick-ride"));
    fireEvent.click(screen.getByTestId("quick-run"));
    expect(onOpen.mock.calls.map((c) => c[0])).toEqual(["ride", "run"]);
  });

  it("an unreadable rotation says so instead of guessing A", async () => {
    stubBoth({ available: false, reason: "down" });
    render(<LibraryScreen onLaunch={() => {}} />);
    await waitFor(() => screen.getByTestId("quick-strength-error"));
    expect(screen.queryByTestId("quick-strength")).toBeNull();
  });
});

describe("Recommended (RECOMMEND)", () => {
  const RLIB: LibraryResponse = {
    ...LIB,
    locations: [{ key: "office", display: "office gym", sessions: [
      { ...SESSION, session_type: "core", display_name: "Test Core" } as never,
      { ...SESSION, session_type: "mobility", display_name: "Test Mobility" } as never,
      { ...SESSION, session_type: "recovery_flow", display_name: "Test Flow", blocks: { type: "recovery_flow" } } as never,
      { ...SESSION, session_type: "strength_c", display_name: "Test C" } as never,
    ] }, { key: "msp_home", display: "home", sessions: [] }],
  };
  function stubAll(rec: unknown) {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      const u = String(url);
      const body = u.includes("recommend") ? rec
        : u.includes("strength-next") ? { available: true, session_type: "strength_c", after: "strength_b" }
        : RLIB;
      return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
    }));
  }

  it("highlights today's recommended button and the More item not done last", async () => {
    stubAll({ available: true, primary: "strength", label: "Strength", strength: "strength_c",
              reason: "Row done · last lift Thu", more: ["core"] });
    render(<LibraryScreen onLaunch={() => {}} onOpenRowLadder={() => {}} />);
    await waitFor(() => expect(screen.getByTestId("quick-strength").className).toContain("quick-btn--rec"));
    expect(screen.getByTestId("quick-row").className).not.toContain("quick-btn--rec");
    expect(screen.getAllByTestId("quick-rec-tag")).toHaveLength(1);
    expect(screen.getByTestId("quick-rec-reason").textContent).toContain("last lift Thu");
    expect(screen.getByText("Test Core").closest("button")!.dataset.recommended).toBe("true");
    expect(screen.getByText("Test Mobility").closest("button")!.dataset.recommended).toBeUndefined();
  });

  it("no highlight on a room picked for this launch only", async () => {
    stubAll({ available: true, primary: "recovery", label: "Recovery", reason: "x", more: ["core"] });
    render(<LibraryScreen onLaunch={() => {}} />);
    await waitFor(() => screen.getByTestId("quick-recovery"));
    fireEvent.click(screen.getByLabelText("Change location for this session"));
    fireEvent.click(screen.getByRole("button", { name: "home" }));
    expect(screen.queryByTestId("quick-rec-tag")).toBeNull();
  });

  it("an unavailable recommendation highlights nothing", async () => {
    stubAll({ available: false, reason: "down" });
    render(<LibraryScreen onLaunch={() => {}} />);
    await waitFor(() => screen.getByTestId("quick-recovery"));
    expect(screen.queryByTestId("quick-rec-tag")).toBeNull();
    expect(screen.queryByTestId("quick-rec-reason")).toBeNull();
  });
});

describe("Bodyweight (SESSION-OPEN 3a)", () => {
  // Synthetic: 2027 dates, no loads at all (every class is no-load).
  const BW_EXERCISES = [
    { name: "Reverse lunge", format: "reps", target_reps: 8, segment: 0, equipment_class: "bodyweight" },
    { name: "TRX row", format: "reps", target_reps: 15, segment: 1, equipment_class: "trx" },
    { name: "Bike — Z3", format: "duration", duration_sec: 180, segment: 1, equipment_class: "cardio" },
    { name: "Dead bug", format: "reps", target_reps: 10, segment: 2, equipment_class: "bodyweight" },
  ];
  const BW = { ...SESSION, session_type: "strength_bw", display_name: "Bodyweight", est_duration_min: 60,
               blocks: { type: "circuit", rounds: 4, exercises: BW_EXERCISES,
                         segments: [{ rounds: 3 }, { rounds: 4 }, { rounds: 2 }] } };
  const STRENGTH = (t: string) => ({ ...SESSION, session_type: t, display_name: `Test ${t}`,
                                    blocks: { type: "circuit", rounds: 1, exercises: [] } });
  const BLIB: LibraryResponse = {
    ...LIB,
    locations: [
      { key: "office", display: "office gym", sessions: [
        SESSION as never, STRENGTH("strength_full") as never, BW as never,
      ] },
      { key: "msp_home", display: "home", sessions: [
        { ...SESSION, session_type: "recovery_flow", display_name: "Test Flow", blocks: { type: "recovery_flow" } } as never,
      ] },
    ],
  };
  function stubBoth(next: unknown) {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      const body = String(url).includes("strength-next") ? next : BLIB;
      return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
    }));
  }

  it("shows a Bodyweight button where the library lists it, and launches strength_bw", async () => {
    stubBoth({ available: true, session_type: "strength_full", after: null });
    const onLaunch = vi.fn();
    render(<LibraryScreen onLaunch={onLaunch} />);
    await waitFor(() => screen.getByTestId("quick-bodyweight"));
    expect(screen.getByTestId("quick-bodyweight").textContent).toContain("Bodyweight");
    expect(screen.getByTestId("quick-bodyweight").textContent).toContain("60 min");
    // The rotation's button is untouched: Circuit A is still "next".
    expect(screen.getByTestId("quick-strength").textContent).toContain("Circuit A");
    fireEvent.click(screen.getByTestId("quick-bodyweight"));
    const [plan, type] = onLaunch.mock.calls[0] as [Plan, string];
    expect(type).toBe("strength_bw");
    expect(plan.session_type).toBe("strength_bw");
    // Never also in "More": it has its own button.
    expect(screen.queryAllByText("Bodyweight").filter((n) => n.className === "library-name")).toHaveLength(0);
  });

  it("is absent in a room the library doesn't list it for", async () => {
    stubBoth({ available: true, session_type: "strength_full", after: null });
    render(<LibraryScreen onLaunch={() => {}} />);
    await waitFor(() => screen.getByTestId("quick-bodyweight"));
    fireEvent.click(screen.getByLabelText("Change location for this session"));
    fireEvent.click(screen.getByRole("button", { name: "home" }));
    expect(screen.queryByTestId("quick-bodyweight")).toBeNull();
  });

  it("does not depend on the rotation: shown even when /strength-next can't be read", async () => {
    stubBoth({ available: false, reason: "down" });
    render(<LibraryScreen onLaunch={() => {}} />);
    await waitFor(() => screen.getByTestId("quick-strength-error"));
    expect(screen.getByTestId("quick-bodyweight")).toBeDefined();
  });

  it("names it everywhere and carries no load fields", async () => {
    const { sessionLabel, STRENGTH_TYPES } = await import("../src/lib/format");
    const { weightStepFor } = await import("../src/lib/weight-step");
    expect(sessionLabel({ session_type: "strength_bw" })).toBe("Bodyweight");
    expect(STRENGTH_TYPES.has("strength_bw")).toBe(true);
    for (const ex of BW_EXERCISES) {
      expect(weightStepFor(ex as never, null).loadMode, ex.name).toBe("none");
    }
  });
});

describe("Recommended: Bodyweight (SESSION-OPEN 3a)", () => {
  const BW = { ...SESSION, session_type: "strength_bw", display_name: "Bodyweight", est_duration_min: 60,
               blocks: { type: "circuit", rounds: 4, exercises: [] } };
  const BDLIB: LibraryResponse = {
    ...LIB, today_location_key: "brown_deer",
    locations: [{ key: "brown_deer", display: "Brown Deer", sessions: [SESSION as never, BW as never] }],
  };
  function stubAll(rec: unknown) {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      const u = String(url);
      const body = u.includes("recommend") ? rec
        : u.includes("strength-next") ? { available: true, session_type: "strength_full", after: null }
        : BDLIB;
      return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
    }));
  }

  it("highlights the Bodyweight button when the recommendation says so", async () => {
    stubAll({ available: true, primary: "bodyweight", label: "Bodyweight", strength: null,
              reason: "Row done · no lift logged yet · this room can't hold the next lift", more: [] });
    render(<LibraryScreen onLaunch={() => {}} />);
    await waitFor(() => expect(screen.getByTestId("quick-bodyweight").className).toContain("quick-btn--rec"));
    expect(screen.getByTestId("quick-bodyweight").textContent).toContain("Recommended");
    expect(screen.queryByTestId("quick-strength")).toBeNull();   // Brown Deer can't hold Full Body
  });

  it("is not highlighted otherwise", async () => {
    stubAll({ available: true, primary: "recovery", label: "Recovery", strength: null, reason: "x", more: [] });
    render(<LibraryScreen onLaunch={() => {}} />);
    await waitFor(() => screen.getByTestId("quick-bodyweight"));
    expect(screen.getByTestId("quick-bodyweight").className).not.toContain("quick-btn--rec");
  });
});
