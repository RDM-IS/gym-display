import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import SetupScreen from "./screens/SetupScreen";
import WorkoutScreen from "./screens/WorkoutScreen";
import DoneScreen from "./screens/DoneScreen";
import ErrorScreen from "./screens/ErrorScreen";
import RestDayScreen from "./screens/RestDayScreen";
import StatusScreen from "./screens/StatusScreen";
import FlowScreen from "./screens/FlowScreen";
import LibraryScreen from "./screens/LibraryScreen";
import RowCircuitScreen from "./screens/RowCircuitScreen";
import SprintsScreen from "./screens/SprintsScreen";
import SteadyScreen from "./screens/SteadyScreen";
import type { PlanStart } from "./lib/week-program";
import { plannedRowKind } from "./lib/row-circuit";
import PrepScreen from "./screens/PrepScreen";
import { swapAlt } from "./lib/swap-alt";
import { endAdhoc, startAdhoc } from "./lib/adhoc";
import PeekScreen, { type PeekMode } from "./screens/PeekScreen";
import type { BarTarget } from "./lib/bottom-bar";
import Nav from "./components/Nav";
import SyncBadge from "./components/SyncBadge";
import {
  fetchLastLogged,
  fetchLoggedToday,
  fetchStatus,
  fetchTodayPlan,
  type FetchStatusResult,
  type FetchTodayResult,
} from "./lib/api";
import { flattenBlocksToSteps } from "./lib/steps";
import { unlockAudio } from "./lib/audio";
import { acquireWakeLock } from "./lib/wake-lock";
import { restoreQueue } from "./lib/log-queue";
import { installViewportVars } from "./lib/viewport";
import { shouldRedirectTodayToStatus, usePath } from "./lib/routing";
import { planFingerprint } from "./lib/adjustment";
import type { LastLoggedEntry, Plan } from "./lib/types";
import type {
  ServerLoggedCount,
  SessionSets,
  SetEntry,
} from "./lib/log-state";

type WorkoutFlow = "setup" | "workout" | "done";

const IN_PROGRESS_KEY = "gym_in_progress";

/** How often /today is re-read before the first set is logged, so a check-in
 * adjustment made at 05:20 reaches an iPad that loaded at 05:00. */
export const PLAN_POLL_MS = 60_000;

interface PlanLoad {
  loading: boolean;
  result: FetchTodayResult | null;
}

interface StatusLoad {
  loading: boolean;
  result: FetchStatusResult | null;
}

function Loading() {
  return (
    <div className="screen screen--center">
      <div className="meta">Loading…</div>
    </div>
  );
}

/** PAIN-1: a check-in day off is a mobility block with zero minutes (the
 * same test RestDayScreen uses). */
function isDayOff(p: Plan | null): boolean {
  const b = p?.blocks as { type?: string; duration_min?: number | null } | undefined;
  return b?.type === "mobility" && b.duration_min === 0;
}

export default function App() {
  const [route, navigate] = usePath();
  const [planLoad, setPlanLoad] = useState<PlanLoad>({ loading: true, result: null });
  const [statusLoad, setStatusLoad] = useState<StatusLoad>({ loading: true, result: null });
  const [flow, setFlow] = useState<WorkoutFlow>("setup");
  const [flowRunning, setFlowRunning] = useState(false);
  // ROW-CIRCUIT: the rower circuit runs full-screen, like a flow.
  const [rowRunning, setRowRunning] = useState(false);
  // WEEK-PROGRAM: what the sprint or steady screen was opened with.
  const [cardioStart, setCardioStart] = useState<Extract<PlanStart, { type: "sprints" | "steady" }> | null>(null);
  // GD-WEEK: read-only Tomorrow / Week, opened from Setup — never mid-workout.
  const [peek, setPeek] = useState<PeekMode | null>(null);
  const onBarNavigate = useCallback((target: BarTarget) => {
    setPeek(target === "today" ? null : target);
  }, []);
  // Status: every bar target leads back to the Workout route; a tap on the
  // Status tab while there re-opens the page (closing a day / previous view).
  const [statusVisit, setStatusVisit] = useState(0);
  const onStatusNavigate = useCallback((target: BarTarget) => {
    // A deliberate trip to Workout: never bounce back to Status.
    autoRedirectedRef.current = true;
    setPeek(target === "today" ? null : target);
    navigate("today");
  }, [navigate]);
  const [totalElapsedSec, setTotalElapsedSec] = useState(0);
  const [interrupted, setInterrupted] = useState(() => {
    try {
      return localStorage.getItem(IN_PROGRESS_KEY) === "1";
    } catch {
      return false;
    }
  });
  const autoRedirectedRef = useRef(false);

  // ── Shared per-set workout state — lifted from WorkoutScreen so it
  //    survives the workout → done transition (DoneScreen's unlogged-set
  //    catch-all uses the same prefill chain).
  const [sessionSets, setSessionSets] = useState<SessionSets>({});
  const [serverLoggedCount, setServerLoggedCount] = useState<ServerLoggedCount>({});
  const [lastLogged, setLastLogged] = useState<Record<string, LastLoggedEntry>>({});
  const [logHasSummary, setLogHasSummary] = useState(false);
  // GD-RESUME: WorkoutScreen waits for this before placing a resumed cursor.
  const [hydrated, setHydrated] = useState(false);

  const handleLoggedSet = useCallback((exerciseName: string, set: SetEntry) => {
    setSessionSets((prev) => {
      const arr = prev[exerciseName] ?? [];
      return { ...prev, [exerciseName]: [...arr, set] };
    });
  }, []);
  const handleSummaryLogged = useCallback(() => setLogHasSummary(true), []);

  // SESSION-LIB: a session started from the library, run through the ordinary
  // screens instead of today's plan. Its logs are ad-hoc (lib/adhoc.ts).
  const [launched, setLaunched] = useState<Plan | null>(null);

  const refreshPlan = useCallback(async () => {
    setPlanLoad({ loading: true, result: null });
    const result = await fetchTodayPlan();
    setPlanLoad({ loading: false, result });
  }, []);

  // ── Keep the plan fresh (FRIDAY-1) ─────────────────────────────────────
  // Re-read /today quietly (no Loading flash) on focus / visibility and every
  // PLAN_POLL_MS until the first set is logged. Mid-workout (or on the Done
  // screen) a changed plan is HELD — the current step never shifts under Ryan
  // — and applied when he's back on the Setup screen.
  const flowRef = useRef(flow);
  flowRef.current = flow;
  // A running Recovery Flow holds plan changes like a running workout does.
  const flowRunningRef = useRef(flowRunning);
  flowRunningRef.current = flowRunning;
  const planLoadRef = useRef(planLoad);
  planLoadRef.current = planLoad;
  const [pendingPlan, setPendingPlan] = useState<FetchTodayResult | null>(null);
  const [anySetLogged, setAnySetLogged] = useState(false);

  const refreshPlanQuiet = useCallback(async () => {
    const result = await fetchTodayPlan();
    if (result.status !== "ok") return;           // keep what's on screen
    const cur = planLoadRef.current.result;
    const curPlan = cur?.status === "ok" ? cur.plan : null;
    if (planFingerprint(curPlan) === planFingerprint(result.plan)) return;
    if (flowRef.current === "setup" && !flowRunningRef.current) {
      setPendingPlan(null);
      setPlanLoad({ loading: false, result });
    } else {
      setPendingPlan(result);
    }
  }, []);

  useEffect(() => {
    if (flow === "setup" && !flowRunning && pendingPlan) {
      setPlanLoad({ loading: false, result: pendingPlan });
      setPendingPlan(null);
    }
  }, [flow, flowRunning, pendingPlan]);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") void refreshPlanQuiet();
    };
    const onFocus = () => void refreshPlanQuiet();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onFocus);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onFocus);
    };
  }, [refreshPlanQuiet]);

  const localSetLogged =
    Object.values(sessionSets).some((a) => a.length > 0) ||
    Object.values(serverLoggedCount).some((n) => n > 0);
  const stopPolling = anySetLogged || localSetLogged;

  useEffect(() => {
    if (route !== "today" || stopPolling) return;
    const id = window.setInterval(() => {
      void (async () => {
        const logged = await fetchLoggedToday();
        if (logged.status === "ok" && logged.data.exercises.some((e) => e.set_count > 0)) {
          setAnySetLogged(true);
          return;
        }
        await refreshPlanQuiet();
      })();
    }, PLAN_POLL_MS);
    return () => window.clearInterval(id);
  }, [route, stopPolling, refreshPlanQuiet]);

  const refreshStatus = useCallback(async () => {
    setStatusLoad({ loading: true, result: null });
    const result = await fetchStatus();
    setStatusLoad({ loading: false, result });
  }, []);

  useEffect(() => {
    void refreshPlan();
    void refreshStatus();
  }, [refreshPlan, refreshStatus]);

  // SESSION-OPEN 5a: the Sessions page's week counter reads /status, so read
  // it fresh on the way in — a session logged since the app opened must show.
  useEffect(() => {
    if (route === "library") void refreshStatus();
  }, [route, refreshStatus]);

  // Keyboard-safe layout vars (--vvh / --kb-inset) + any unsynced logs a
  // previous load of this tab left behind.
  useEffect(() => {
    restoreQueue();
    return installViewportVars();
  }, []);

  // Auto-redirect /today → /status when today is rest / missing / already logged.
  // Fires once after status loads. Skipped if user is mid-workout flow.
  useEffect(() => {
    if (autoRedirectedRef.current) return;
    if (launched) return;
    if (route !== "today") return;
    if (peek) return;                  // Tomorrow / Week asked for explicitly
    if (flow !== "setup") return;
    if (statusLoad.loading) return;
    // Wait for the plan too: its blocks.type decides (a Recovery Flow row can
    // still carry session_type rest_mobility).
    if (planLoad.loading) return;
    if (statusLoad.result?.status !== "ok") return;
    const t = statusLoad.result.data.today_summary;
    if (!t) return;
    // blocks.type from the plan payload is the authoritative classifier.
    const blocks_type =
      planLoad.result?.status === "ok"
        ? planLoad.result.plan.blocks?.type ?? null
        : null;
    if (
      shouldRedirectTodayToStatus({
        exists: t.exists,
        is_skipped: t.is_skipped,
        is_logged: t.is_logged,
        session_type: t.session_type,
        blocks_type,
      })
    ) {
      autoRedirectedRef.current = true;
      navigate("status", { replace: true });
    }
  }, [route, flow, statusLoad, planLoad, navigate, peek, launched]);

  const plan: Plan | null =
    planLoad.result?.status === "ok" ? planLoad.result.plan : null;
  const stepCount = useMemo(
    () => (plan ? flattenBlocksToSteps(plan.blocks).steps.length : 0),
    [plan]
  );

  // Hydrate the shared workout state when a workout starts: /today/logged for
  // set counts (mid-workout reload safety) and /last_logged for prefill.
  const hydrateWorkoutState = useCallback(async (currentPlan: Plan, opts: { adhoc?: boolean } = {}) => {
    const names: string[] = [];
    const b = currentPlan.blocks;
    if (b?.type === "circuit" && Array.isArray(b.exercises)) {
      for (const e of b.exercises) names.push(e.name);
    }
    const fin = b?.finisher;
    if (fin && Array.isArray(fin.exercises)) {
      for (const e of fin.exercises) names.push(e.name);
    }
    setHydrated(false);
    const [loggedR, lastR] = await Promise.all([
      // An ad-hoc session starts from zero: today's logged counts belong to
      // today's plan row, not to this launch.
      opts.adhoc ? Promise.resolve(null) : fetchLoggedToday(),
      fetchLastLogged(names),
    ]);
    if (loggedR && loggedR.status === "ok") {
      const counts: ServerLoggedCount = {};
      for (const e of loggedR.data.exercises) counts[e.exercise] = e.set_count;
      setServerLoggedCount(counts);
      setLogHasSummary(loggedR.data.has_session_summary);
    }
    if (lastR.status === "ok") {
      setLastLogged(lastR.data.by_exercise);
    }
    setHydrated(true);
  }, []);

  const onStart = useCallback(() => {
    if (!plan) return;
    // Inside the Start tap: iOS only unlocks audio (and grants the wake lock
    // most reliably) from a user gesture.
    void unlockAudio();
    void acquireWakeLock();
    try { localStorage.setItem(IN_PROGRESS_KEY, "1"); } catch { /* ignore */ }
    setInterrupted(false);
    setSessionSets({});         // fresh session — discard any stale entries
    setLogHasSummary(false);
    setHydrated(false);
    setFlow("workout");
    void hydrateWorkoutState(plan);
  }, [plan, hydrateWorkoutState]);

  const onDone = useCallback((elapsed_sec: number) => {
    setTotalElapsedSec(elapsed_sec);
    try { localStorage.removeItem(IN_PROGRESS_KEY); } catch { /* ignore */ }
    setFlow("done");
  }, []);

  const onLaunch = useCallback((p: Plan, sessionType: string) => {
    startAdhoc(sessionType);
    setLaunched(p);
    setSessionSets({});
    setServerLoggedCount({});
    setLogHasSummary(false);
    setFlow("setup");
    autoRedirectedRef.current = true;          // a launch is not a rest-day redirect
    navigate("today");
  }, [navigate]);

  const endLaunch = useCallback(() => {
    endAdhoc();
    setLaunched(null);
    setFlow("setup");
  }, []);

  const onStartLaunched = useCallback(() => {
    if (!launched) return;
    void unlockAudio();
    void acquireWakeLock();
    setHydrated(false);
    setFlow("workout");
    void hydrateWorkoutState(launched, { adhoc: true });
  }, [launched, hydrateWorkoutState]);

  /** WEEK-PROGRAM: the steady screen already asked everything, so its Start is
   * the start: no second setup page. */
  const onStartSteady = useCallback((p: Plan) => {
    void unlockAudio();
    void acquireWakeLock();
    onLaunch(p, p.session_type);
    setHydrated(false);
    setFlow("workout");
    void hydrateWorkoutState(p, { adhoc: true });
  }, [onLaunch, hydrateWorkoutState]);

  const onBackToStart = useCallback(() => {
    setFlow("setup");
  }, []);

  const onBackToHome = useCallback(() => {
    try { localStorage.removeItem(IN_PROGRESS_KEY); } catch { /* ignore */ }
    setInterrupted(false);
    setFlow("setup");
  }, []);

  // Render --------------------------------------------------------------

  // The workout screen is full-immersive — it carries its own header.
  const immersive = (route === "today" && (flow === "workout" || flowRunning))
    || ((route === "row" || route === "ladder" || route === "ride" || route === "run"
        || route === "sprints") && rowRunning);
  const chrome = immersive ? null : (
    <>
      <Nav route={route} onNavigate={(r) => {
        setPeek(null);
        // Leaving a launched session that isn't running ends it.
        if (launched && flow === "setup" && !flowRunning) endLaunch();
        if (r === "status") setStatusVisit((n) => n + 1);
        else autoRedirectedRef.current = true;   // the Workout tab means Workout
        navigate(r);
      }} />
      <div className="floating-badges">
        <SyncBadge />
      </div>
    </>
  );

  // ---- /status route ----
  if (route === "status") {
    return (
      <>
        {chrome}
        <StatusScreen key={`status-${statusVisit}`} onNavigate={onStatusNavigate}
          onOpenSessions={() => { autoRedirectedRef.current = true; navigate("library"); }} />
      </>
    );
  }

  // ---- /prep route (PREP-1) ----
  if (route === "prep") {
    return (
      <>
        {chrome}
        <PrepScreen />
      </>
    );
  }

  // ---- /row route (ROW-CIRCUIT) ----
  if (route === "row") {
    return (
      <>
        {chrome}
        <RowCircuitScreen onRunningChange={setRowRunning} onExit={() => navigate("library")} />
      </>
    );
  }

  // ---- /ride and /run (QUICK-START) ----
  if (route === "ride" || route === "run") {
    return (
      <>
        {chrome}
        <RowCircuitScreen key={route} kind={route} onRunningChange={setRowRunning}
          onExit={() => navigate("library")} />
      </>
    );
  }

  // ---- /sprints and /steady (WEEK-PROGRAM) ----
  if (route === "sprints") {
    return (
      <>
        {chrome}
        <SprintsScreen plan={cardioStart?.type === "sprints" ? cardioStart : null}
          onRunningChange={setRowRunning} onExit={() => navigate("library")} />
      </>
    );
  }
  if (route === "steady") {
    const s = cardioStart?.type === "steady" ? cardioStart : null;
    return (
      <>
        {chrome}
        <SteadyScreen minutes={s?.minutes} machine={s?.machine}
          today={new Date().toLocaleDateString("en-CA")} onStart={onStartSteady} />
      </>
    );
  }

  // ---- /row-ladder route (ROW-LADDER) ----
  if (route === "ladder") {
    return (
      <>
        {chrome}
        <RowCircuitScreen kind="ladder" onRunningChange={setRowRunning} onExit={() => navigate("library")} />
      </>
    );
  }

  // ---- /library route (SESSION-LIB) ----
  if (route === "library") {
    return (
      <>
        {chrome}
        <LibraryScreen
          onLaunch={onLaunch}
          onOpenRowCircuit={() => navigate("row")}
          onOpenRowLadder={() => navigate("ladder")}
          onOpenLadder={(k) => navigate(k)}
          onOpenCardio={(s) => {
            setCardioStart(typeof s === "string" ? null : s);
            navigate(typeof s === "string" ? s : s.type);
          }}
          dayOff={isDayOff(plan)}
          status={statusLoad.loading ? null : statusLoad.result}
          onMadeUp={() => {
            // Today's row is now the session: reload it and go run it as planned work.
            autoRedirectedRef.current = true;
            void refreshPlan();
            void refreshStatus();
            navigate("today");
          }}
        />
      </>
    );
  }

  // ---- a session launched from the library ----
  if (launched) {
    if (launched.blocks?.type === "recovery_flow") {
      return (
        <>
          {chrome}
          <FlowScreen key="flow-launched" plan={launched} onRunningChange={setFlowRunning} />
        </>
      );
    }
    return (
      <>
        {chrome}
        {flow === "setup" && (
          <SetupScreen plan={launched} interrupted={false} onStart={onStartLaunched}
            onSwap={(name) => setLaunched((p) => (p ? swapAlt(p, name) : p))} />
        )}
        {flow === "workout" && (
          <WorkoutScreen
            key="workout-launched"
            plan={launched}
            sessionSets={sessionSets}
            serverLoggedCount={serverLoggedCount}
            lastLogged={lastLogged}
            hasSummary={logHasSummary}
            onLoggedSet={handleLoggedSet}
            onSummaryLogged={handleSummaryLogged}
            onDone={(sec) => { setTotalElapsedSec(sec); setFlow("done"); }}
            onBackToHome={endLaunch}
            hydrated={hydrated}
          />
        )}
        {flow === "done" && (
          <DoneScreen
            plan={launched}
            total_elapsed_sec={totalElapsedSec}
            sessionSets={sessionSets}
            serverLoggedCount={serverLoggedCount}
            lastLogged={lastLogged}
            hasSummary={logHasSummary}
            onLoggedSet={handleLoggedSet}
            onSummaryLogged={handleSummaryLogged}
            onBack={() => { endLaunch(); navigate("library"); }}
          />
        )}
      </>
    );
  }

  // ---- /today route (default) ----
  if (planLoad.loading) {
    return (
      <>
        {chrome}
        <Loading />
      </>
    );
  }

  const result = planLoad.result;
  if (!result) return null;

  if (result.status === "no_plan") {
    return (
      <>
        {chrome}
        <ErrorScreen
          title="No workout today"
          message={`${result.message} Open Status to see this week.`}
          onRetry={refreshPlan}
        />
      </>
    );
  }
  if (result.status === "error") {
    return (
      <>
        {chrome}
        <ErrorScreen title="No plan available" message={result.message} onRetry={refreshPlan} />
      </>
    );
  }

  // Rest-day classification: is_skipped, session_type='rest_mobility', or
  // blocks.type='mobility' (session_type alone is ambiguous).
  const blocksType = result.plan.blocks?.type;

  if (peek && flow === "setup" && !flowRunning) {
    return (
      <>
        {chrome}
        <PeekScreen key={peek} mode={peek} onNavigate={onBarNavigate} />
      </>
    );
  }

  // ROW-LADDER: a planned rower cardio day runs as the ladder (replacing
  // ROW-BUILD #269), logged against this plan row. Gate-passed Zone 4 days
  // keep the interval screen.
  // ROW-SCHEDULE: the row says ladder or circuit.
  const rowKind = plannedRowKind(result.plan);
  if (rowKind) {
    return (
      <>
        {chrome}
        <RowCircuitScreen
          key={`${rowKind}-${result.plan.plan_id}`}
          kind={rowKind} planId={result.plan.plan_id} onRunningChange={setFlowRunning}
        />
      </>
    );
  }

  // YOGA-1: a Recovery Flow runs in its own hands-free player.
  if (blocksType === "recovery_flow" && !result.plan.is_skipped) {
    return (
      <>
        {chrome}
        <FlowScreen
          key={`flow-${result.plan.plan_id}`}
          plan={result.plan}
          onRunningChange={setFlowRunning}
          onNavigate={onBarNavigate}
        />
      </>
    );
  }
  const isRestDay =
    result.plan.is_skipped ||
    result.plan.session_type === "rest_mobility" ||
    // migration 042 (EVENING-1) gave rest mornings their own type
    result.plan.session_type === "rest" ||
    blocksType === "rest" ||
    blocksType === "mobility";

  if (isRestDay) {
    return (
      <>
        {chrome}
        <RestDayScreen plan={result.plan} onNavigate={onBarNavigate}
          onOpenLibrary={() => navigate("library")} />
      </>
    );
  }

  if (stepCount === 0) {
    return (
      <>
        {chrome}
        <ErrorScreen
          title="Plan has no steps"
          message="Plan loaded but produced no steps. Check the plan in Artemis."
          onRetry={refreshPlan}
        />
      </>
    );
  }

  return (
    <>
      {chrome}
      {flow === "setup" && (
        <SetupScreen plan={result.plan} interrupted={interrupted} onStart={onStart} onNavigate={onBarNavigate} />
      )}
      {flow === "workout" && (
        <WorkoutScreen
          key={`workout-${result.plan.plan_id}`}
          plan={result.plan}
          sessionSets={sessionSets}
          serverLoggedCount={serverLoggedCount}
          lastLogged={lastLogged}
          hasSummary={logHasSummary}
          onLoggedSet={handleLoggedSet}
          onSummaryLogged={handleSummaryLogged}
          onDone={onDone}
          onBackToHome={onBackToHome}
          hydrated={hydrated}
        />
      )}
      {flow === "done" && (
        <DoneScreen
          plan={result.plan}
          total_elapsed_sec={totalElapsedSec}
          sessionSets={sessionSets}
          serverLoggedCount={serverLoggedCount}
          lastLogged={lastLogged}
          hasSummary={logHasSummary}
          onLoggedSet={handleLoggedSet}
          onSummaryLogged={handleSummaryLogged}
          onBack={onBackToStart}
        />
      )}
    </>
  );
}
