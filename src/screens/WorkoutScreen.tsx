import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import {
  exercisePrompt,
  fitsInRest,
  lastSessionAverage,
  promptTarget,
  repsLeftHint,
} from "../lib/strength-cues";
import { speak, stopSpeech } from "../lib/audio";
import StrengthTiles from "../components/StrengthTiles";
import { submitLog } from "../lib/log-queue";
import MusicPlayer from "../components/MusicPlayer";
import Figure from "../components/Figure";
import SwitchSides from "../components/SwitchSides";
import { heldSec, SIDE_LABEL, sideNow, type SidePhase } from "../lib/sides";
import { SessionShell, StageCards, useStacked } from "../components/SessionShell";
import UpNextTiles from "../components/UpNextTiles";
import { setupReminder } from "../lib/set-notes";
import { storedRate } from "../lib/voice";
import { hasNoLoad } from "../lib/weight-step";
import { fetchSessions } from "../lib/api";
import {
  formatMMSS,
  initTimer,
  isFirstStepCursor,
  selectCurrentStep,
  selectElapsedSec,
  selectIsHolding,
  selectNextStep,
  selectCanDeferCurrent,
  selectCanDeferNext,
  selectRemainingSec,
  selectStepElapsedSec,
  timerReducer,
  type FlatSession,
  type Step,
} from "../lib/timer";
import { flattenBlocksToSteps, nextExerciseFor } from "../lib/steps";
import { resumeCursor, setForVisit, upcomingVisit, visitIndexAt } from "../lib/resume";
import { isRecord, targetFor, type Target } from "../lib/target";
import { afterSet, coachLine, spokenTarget } from "../lib/coach";
import {
  beepCountdown,
  beepEndOfRest,
  beepEndOfRound,
  beepEndOfWork,
  beepEndOfWorkout,
  toggleMuted,
} from "../lib/audio";
import { acquireWakeLock, releaseWakeLock, takeWakeHint } from "../lib/wake-lock";
import {
  buildCompletionMap,
  computePrefill,
  lastShownFor,
  loggedCountFor,
  repsDropped,
  REPS_DROP_MORE_REST,
  restAutoContinues,
  totalSetsFor,
  type SessionSets,
  type ServerLoggedCount,
  type SetEntry,
} from "../lib/log-state";
import { useSwipe } from "../lib/use-swipe";
import type { LastLoggedEntry, Plan, PlannedExercise, SessionDayRow } from "../lib/types";
import JourneyMap from "../components/JourneyMap";
import InlineExerciseLogger from "../components/InlineExerciseLogger";
import { exerciseTags } from "../lib/adjustment";
import LogPanel from "./LogPanel";
import { GENTLE, gentleSummary, movesDone, movesNeeded, newGentleSession } from "../lib/gentle";

const TINT_CLASS: Record<Step["kind"], string> = {
  warmup: "tint--warmup",
  exercise: "tint--work",
  rest: "tint--rest",
  cooldown: "tint--cooldown",
};

interface Props {
  plan: Plan;
  sessionSets: SessionSets;
  serverLoggedCount: ServerLoggedCount;
  lastLogged: Record<string, LastLoggedEntry>;
  hasSummary: boolean;
  onLoggedSet: (exerciseName: string, set: SetEntry) => void;
  onSummaryLogged: () => void;
  onDone: (total_elapsed_sec: number) => void;
  onBackToHome: () => void;
  /** GD-RESUME: today's logged counts have arrived (or failed to). Until then
   * the cursor can't know where a resumed workout left off. */
  hydrated?: boolean;
}

function haptic(ms = 30): void {
  try {
    navigator.vibrate?.(ms);
  } catch {
    /* no-op on iPad */
  }
}

/** Workout screen for an iPad at arm's length.
 *
 * Density follows the step cursor:
 *   glance — active set / timed step: name, target, set x/y, big timer.
 *   log    — the rest after a planned exercise: the per-set logger for the
 *            set just finished, controls in the bottom half.
 * Landscape: journey map (~35%) | active pane. Portrait / narrow: stacked, map
 * collapsed to a strip. Horizontal swipe on the pane = next / prev step. */
// MUSIC-1: same reasoning as FlowScreen -- the player is mounted by the wrapper
// so advancing a set, a round or an exercise cannot remount the iframe. Only
// Core and Mobility resolve to a playlist today (see lib/music.ts); every other
// circuit renders no player, so lifts are unaffected.
export default function WorkoutScreen(props: Props) {
  return (
    <>
      <WorkoutRun {...props} />
      <MusicPlayer sessionType={props.plan.session_type} />
    </>
  );
}

function WorkoutRun({
  plan,
  sessionSets,
  serverLoggedCount,
  lastLogged,
  hasSummary,
  onLoggedSet,
  onSummaryLogged,
  onDone,
  onBackToHome,
  hydrated = true,
}: Props) {
  const session: FlatSession = useMemo(() => flattenBlocksToSteps(plan.blocks), [plan]);
  const [state, dispatch] = useReducer(timerReducer, session, initTimer);

  // GD-STRENGTH-CUES: prior sessions, for the spoken "your last sets averaged".
  // /sessions already exists and already returns per-set rows, so this needs no
  // API change — and /last_logged, the "Last:" hint and the stepper prefill are
  // deliberately untouched: the top set is the right thing to prefill against.
  const todayISO = plan.plan_date;
  const [priorDays, setPriorDays] = useState<SessionDayRow[]>([]);
  const spokenForRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    let live = true;
    void fetchSessions(30).then((r) => {
      if (live && r.status === "ok") setPriorDays(r.data.days ?? []);
    });
    return () => { live = false; };
  }, []);
  const [now, setNow] = useState(() => performance.now());
  const [logPanelOpen, setLogPanelOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [mapOpen, setMapOpen] = useState(false);
  // FULLBODY-ABC: sets he skipped ("visit:name"), and the rest whose "Start
  // early" has been tapped once and is asking.
  const [skippedSets, setSkippedSets] = useState<ReadonlySet<string>>(new Set());
  const [earlyAsk, setEarlyAsk] = useState<string | null>(null);
  const [wakeHint, setWakeHint] = useState(false);
  const stacked = useStacked();

  const lastIndexRef = useRef(0);
  const lastBeepSecRef = useRef<number | null>(null);
  const holdBeepKeyRef = useRef<string | null>(null);
  const suppressIndexAudioRef = useRef(false);
  const doneFiredRef = useRef(false);

  // Start + screen wake lock (re-acquired whenever the page becomes visible).
  // Audio was unlocked by the Start tap in App.
  useEffect(() => {
    dispatch({ type: "START", now_ms: performance.now() });
    newGentleSession();
    void acquireWakeLock().then((ok) => setWakeHint(takeWakeHint(ok)));
    function onVis() {
      if (document.visibilityState === "visible") void acquireWakeLock();
    }
    document.addEventListener("visibilitychange", onVis);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      void releaseWakeLock();
    };
  }, []);

  // GD-RESUME: once the logged counts are in, a resumed workout picks up at
  // its first unlogged set — but only if Ryan hasn't already moved off the
  // first step himself. Once only.
  const resumedRef = useRef(false);
  /** The next step change is not a finished move, so mobility and core must not
   * log it. Set only when the step really will change: otherwise it stays set
   * and swallows the next move he does finish. */
  const unlogged = useRef(false);
  useEffect(() => {
    if (resumedRef.current || !hydrated || state.status === "idle") return;
    resumedRef.current = true;
    if (state.cursor.stepIndex !== 0 || state.cursor.currentRound !== 1) return;
    const names = collectExerciseNames(plan);
    const to = resumeCursor(state.steps, names,
      (n) => loggedCountFor(n, sessionSets, serverLoggedCount));
    if (!to || (to.stepIndex === 0 && to.currentRound === 1)) return;
    suppressIndexAudioRef.current = true;
    unlogged.current = true;
    dispatch({ type: "JUMP", cursor: to, now_ms: performance.now() });
  }, [hydrated, state.status, state.cursor, state.steps, plan, sessionSets, serverLoggedCount]);

  useEffect(() => {
    if (state.status !== "running") return;
    const id = window.setInterval(() => {
      const t = performance.now();
      setNow(t);
      dispatch({ type: "TICK", now_ms: t });
    }, 100);
    return () => window.clearInterval(id);
  }, [state.status]);

  const current = selectCurrentStep(state);
  // GD-RESUME: which visit of its exercise this step is (the round, in a plain
  // circuit). Set numbers and "already logged" are judged against this.
  const visitName = current?.kind === "exercise"
    ? current.exerciseRef?.name
    : current?.kind === "rest" ? current.precedingExerciseRef?.name : undefined;
  const visit = useMemo(
    () => (visitName ? visitIndexAt(state.steps, state.cursor, visitName) : 1),
    [state.steps, state.cursor, visitName],
  );
  const upNext = selectNextStep(state);
  const remaining = selectRemainingSec(state, now);
  /** BOTH-SIDES: which side he is on. The clock shown, the 3-2-1 and the bar
   * all follow the side, not the whole step. */
  const side = sideNow(current?.side_sec, current?.duration_sec ?? 0, remaining);
  const shownLeft = side ? side.left : remaining;
  const elapsed = selectElapsedSec(state, now);
  const stepElapsed = selectStepElapsedSec(state, now);
  const holding = selectIsHolding(state, now);
  const isPaused = state.status === "paused";
  const strengthSet = current?.kind === "exercise" && !!current.holdAtEnd;
  // GD-DEFER: "Busy — later" on this exercise, or on the rest's "Next:".
  const unpairedSec = (plan.blocks?.type === "circuit" ? plan.blocks.unpaired_rest_sec : null) ?? 120;
  /** A set in a minimum-rest session, reps or timed. */
  const strengthSetOrTimed = current?.kind === "exercise"
    && plan.blocks?.type === "circuit" && !!plan.blocks.min_rest;
  /** Mobility and core: they log themselves, and have no machine to be busy. */
  const gentle = GENTLE.has(plan.session_type);
  const canDeferCurrent = selectCanDeferCurrent(state);
  const canDeferNext = selectCanDeferNext(state);
  // When the step began, counted from the start of the workout: a pause moves
  // both, so coming back is the same step. Keyed on the clock itself, every
  // return rebuilt the card he was typing a set into and sounded the rest again.
  const stepKey = `${state.cursor.stepIndex}:${state.cursor.currentRound}:${
    Math.round((state.step_started_at_ms ?? 0) - (state.workout_started_at_ms ?? 0))}`;

  // FULLBODY-ABC: a minimum rest with another set after it. `locked` = the
  // minimum hasn't passed, so nothing but "Start early" moves on.
  const restLeadsTo = current?.kind === "rest"
    ? nextExerciseFor(state.steps, state.cursor.stepIndex, state.cursor.currentRound) : null;
  const minRest = !!current?.minRest && restLeadsTo !== null;
  const locked = minRest && !holding;

  // End-of-previous-step cue on cursor change.
  useEffect(() => {
    if (state.cursor.stepIndex === lastIndexRef.current) return;
    if (!suppressIndexAudioRef.current) {
      const prev = state.steps[lastIndexRef.current];
      if (prev && !prev.holdAtEnd) {
        if (prev.kind === "exercise" || prev.kind === "warmup") beepEndOfWork();
        else if (prev.kind === "rest") {
          if (prev.isRoundBreak) beepEndOfRound();
          else beepEndOfRest();
        }
      }
    }
    suppressIndexAudioRef.current = false;
    lastIndexRef.current = state.cursor.stepIndex;
  }, [state.cursor.stepIndex, state.steps]);

  // GD-REST-AUTOCONTINUE: a logging rest that has run out and whose set is
  // already entered advances itself — hands are on the weight, not the iPad.
  // An unlogged rest still holds. Paused stays paused.
  useEffect(() => {
    if (!holding || state.status !== "running") return;
    if (!gentle && !restAutoContinues(current, visit, sessionSets, serverLoggedCount)) {
      return;
    }
    suppressIndexAudioRef.current = true;
    dispatch({ type: "NEXT_STEP", now_ms: performance.now() });
  }, [gentle, holding, state.status, current, visit, sessionSets,
      serverLoggedCount]);

  // TODAYS-TARGET: one weight and rep count for a set of a Full Body lift,
  // the same on screen, in the voice and on the card he logs it with.
  const targetOf = (ex: PlannedExercise | null | undefined, setNum: number): Target | null => {
    if (!ex) return null;
    const total = totalSetsFor(plan, ex.name);
    return targetFor({ plan, ex, setNum: Math.min(setNum, total), total, date: todayISO, days: priorDays,
      last: lastLogged[ex.name] ?? null,
      today: (sessionSets[ex.name] ?? []).filter((s) => s.set_num < setNum) });
  };
  const upcoming = (name: string) => upcomingVisit(state.steps, state.cursor, name);

  // The first lift has no rest before it, so its target is said as the last
  // warm-up stage starts, while there is still time to load the bar.
  const firstLift = current?.kind === "warmup" && state.steps[state.cursor.stepIndex + 1]?.kind === "exercise"
    ? state.steps[state.cursor.stepIndex + 1].exerciseRef ?? null : null;
  const firstLiftSaid = useRef(false);
  useEffect(() => {
    if (!firstLift || firstLiftSaid.current || !hydrated) return;
    const t = targetOf(firstLift, 1);
    if (!t) return;
    firstLiftSaid.current = true;
    const text = spokenTarget(firstLift.name, t, `${todayISO}${firstLift.name}`,
      (s) => fitsInRest(s, current?.duration_sec ?? 0, storedRate()));
    if (text) speak(text);
  // Once, when the stage starts; later renders carry nothing new to say.
  }, [firstLift, hydrated]);

  // GD-STRENGTH-CUES: one spoken prompt per exercise per ROUND (GD-ROUND-CUES,
  // 2026-09-23), at the START of the rest period that precedes it. Not between
  // sets of the same exercise, and not before the first — there is no rest to
  // say it in. The beeps are untouched; this rides alongside them.
  useEffect(() => {
    const target = promptTarget(state.steps, state.cursor.stepIndex,
                                spokenForRef.current, state.cursor.currentRound);
    if (!target) return;
    const { exercise: ex, restSec, key } = target;
    const t = targetOf(ex, upcoming(ex.name));
    if (t) {
      spokenForRef.current.add(key);
      const said = spokenTarget(ex.name, t, `${todayISO}${ex.name}`, (s) => fitsInRest(s, restSec, storedRate()));
      if (said) speak(said);
      return;
    }
    const average = lastSessionAverage(priorDays, ex.name, todayISO);
    const text = exercisePrompt({
      name: ex.name,
      reps: ex.format === "reps" ? ex.target_reps ?? null : null,
      cap: ex.rpe_cap ?? plan.blocks?.rpe_cap ?? plan.target_rpe ?? null,
      bodyweight: hasNoLoad(ex, plan.blocks?.load_config),
      average,
    });
    // A rest too short to finish the sentence gets no prompt at all, rather
    // than a voice still talking when the next set starts.
    if (!fitsInRest(text, restSec, storedRate())) return;
    spokenForRef.current.add(key);
    speak(text);
  }, [state.cursor.stepIndex, state.cursor.currentRound, state.steps, priorDays,
      todayISO, plan]);

  useEffect(() => {
    lastBeepSecRef.current = null;
  }, [state.step_started_at_ms]);

  // 3-2-1 countdown on timed steps and rests (not on open-ended strength sets).
  useEffect(() => {
    if (state.status !== "running" || strengthSet) return;
    const sec = Math.ceil(shownLeft);
    if (sec >= 1 && sec <= 3 && lastBeepSecRef.current !== sec) {
      lastBeepSecRef.current = sec;
      beepCountdown();
    }
  }, [shownLeft, state.status, strengthSet]);

  // BOTH-SIDES: said and sounded when he should move, and again when he should
  // be set. Entering the step itself is cued like any other.
  const sidePhase = side?.phase ?? null;
  const sideRef = useRef<{ key: string; phase: SidePhase | null }>({ key: "", phase: null });
  useEffect(() => {
    const was = sideRef.current;
    sideRef.current = { key: stepKey, phase: sidePhase };
    if (was.key !== stepKey || was.phase === sidePhase || state.status !== "running") return;
    lastBeepSecRef.current = null;
    if (sidePhase === "swap") { beepEndOfWork(); haptic(80); speak("Switch sides."); }
    else if (sidePhase === "second") { beepEndOfRest(); haptic(80); }
  }, [stepKey, sidePhase, state.status]);

  // A logging rest that has run out: cue once, then wait for the user.
  useEffect(() => {
    if (!holding || strengthSet || holdBeepKeyRef.current === stepKey) return;
    holdBeepKeyRef.current = stepKey;
    beepEndOfRest();
    haptic(80);
  }, [holding, strengthSet, stepKey]);

  useEffect(() => {
    if (state.status === "done" && !doneFiredRef.current) {
      doneFiredRef.current = true;
      beepEndOfWorkout();
      onDone(elapsed);
    }
  }, [state.status, elapsed, onDone]);

  // Mobility and core log themselves: doing the move is the whole record. Asking
  // for reps and an effort score after every stretch was most of the session.
  // Leaving a move forward, by "Set done" or by its timer, logs it as planned;
  // Skip, Prev, Restart and End do not.
  const leaving = useRef<{ key: string; ex: PlannedExercise | null }>({ key: "", ex: null });
  const doneKey = `${state.cursor.stepIndex}:${state.cursor.currentRound}:${state.status === "done"}`;
  const gentleEx = gentle && current?.kind === "exercise" ? current.exerciseRef ?? null : null;
  useEffect(() => {
    const was = leaving.current;
    if (was.key === doneKey) return;
    leaving.current = { key: doneKey, ex: state.status === "done" ? null : gentleEx };
    const skip = unlogged.current;
    unlogged.current = false;
    if (!was.ex || skip) return;
    const ex = was.ex;
    const setNum = loggedCountFor(ex.name, sessionSets, serverLoggedCount) + 1;
    if (setNum > totalSetsFor(plan, ex.name)) return;
    const reps = ex.format === "reps" ? ex.target_reps ?? null : null;
    onLoggedSet(ex.name, { set_num: setNum, weight_lbs: null, reps_done: reps, rpe_actual: null, setup: null });
    void submitLog({ plan_id: plan.plan_id, exercise: ex.name, log_type: "strength_set", sets: [{
      set_num: setNum, reps_done: reps, weight_lbs: null, rpe_actual: null, is_skipped: false, notes: null,
      duration_sec: ex.format === "reps" ? null : heldSec(ex) }] });
  }, [doneKey, gentleEx, plan, sessionSets, serverLoggedCount, onLoggedSet, state.status]);

  // Leaving the app pauses, and coming back carries on, the same as yoga. A
  // pause he chose himself stays. Mobility and core past half also record
  // themselves on the way out, in case he doesn't come back.
  const atAway = useRef<{ status: string; summary: () => void }>({ status: "", summary: () => {} });
  const awaySent = useRef(false);
  atAway.current = { status: state.status, summary: () => {
    if (!gentle || awaySent.current) return;
    const m = movesDone(plan, sessionSets, serverLoggedCount);
    if (m.done === 0 || m.done < movesNeeded(m.total)) return;
    awaySent.current = true;
    void submitLog(gentleSummary(plan, m, elapsed), { keepalive: true });
  } };
  useEffect(() => {
    let byItself = false;
    function away() {
      if (atAway.current.status === "running" && !byItself) {
        byItself = true;
        dispatch({ type: "PAUSE", now_ms: performance.now() });
        stopSpeech();
      }
      if (atAway.current.status !== "done") atAway.current.summary();
    }
    function onVis() {
      if (document.visibilityState === "hidden") { away(); return; }
      if (!byItself) return;
      byItself = false;
      const t = performance.now();
      setNow(t);
      dispatch({ type: "RESUME", now_ms: t });
    }
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("pagehide", away);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("pagehide", away);
    };
  }, []);

  // ── Actions ────────────────────────────────────────────────────────────
  function togglePause() {
    haptic();
    const t = performance.now();
    // The clock stood still while paused. Move it with the resume, or one frame
    // shows the step as it was that long ago: the other side, and its cue again.
    setNow(t);
    if (state.status === "running") dispatch({ type: "PAUSE", now_ms: t });
    else if (state.status === "paused") dispatch({ type: "RESUME", now_ms: t });
  }
  function restartStep() {
    dispatch({ type: "RESTART_STEP", now_ms: performance.now() });
  }
  function prevStep() {
    haptic();
    unlogged.current = !isFirstStepCursor(state);
    suppressIndexAudioRef.current = true;
    dispatch({ type: "PREV_STEP", now_ms: performance.now() });
  }
  function nextStep() {
    haptic();
    suppressIndexAudioRef.current = true;
    dispatch({ type: "NEXT_STEP", now_ms: performance.now() });
  }
  /** Skip ▶ on a set: in a minimum-rest session the pair no longer rests this
   * muscle for him, so the rest that follows is the longer one. */
  function skipSet() {
    if (gentle && visitName) {
      setSkippedSets((s) => new Set(s).add(`${visit}:${visitName}`));
      unlogged.current = true;
    }
    if (!strengthSetOrTimed || !visitName) { nextStep(); return; }
    setSkippedSets((s) => new Set(s).add(`${visit}:${visitName}`));
    haptic();
    suppressIndexAudioRef.current = true;
    dispatch({ type: "SKIP_SET", now_ms: performance.now(), unpaired_sec: unpairedSec });
  }
  function startEarly() {
    if (earlyAsk !== stepKey) { haptic(); setEarlyAsk(stepKey); return; }
    setEarlyAsk(null);
    nextStep();
  }
  function deferCurrent() {
    haptic();
    suppressIndexAudioRef.current = true;
    dispatch({ type: "DEFER_CURRENT", now_ms: performance.now() });
  }
  function deferNext() {
    haptic();
    dispatch({ type: "DEFER_NEXT" });
  }
  function restartWorkout() {
    unlogged.current = !isFirstStepCursor(state);
    suppressIndexAudioRef.current = true;
    dispatch({ type: "RESTART_WORKOUT", now_ms: performance.now() });
  }
  function endWorkout() {
    unlogged.current = true;
    suppressIndexAudioRef.current = true;
    dispatch({ type: "END_WORKOUT" });
  }

  const swipe = useSwipe((dir) => {
    if (dir !== "left") prevStep();
    else if (!locked) (gentle ? skipSet : nextStep)();
  });

  const planExerciseNames = useMemo(() => collectExerciseNames(plan), [plan]);
  const completionMap = useMemo(
    () => buildCompletionMap(plan, planExerciseNames, sessionSets, serverLoggedCount),
    [plan, planExerciseNames, sessionSets, serverLoggedCount],
  );

  // The set number a logging rest is for is pinned when the rest begins, so
  // logging it doesn't immediately offer the next set in the same rest.
  const restEntryRef = useRef<{ key: string; setNum: number } | null>(null);
  const restExercise =
    !gentle && current?.kind === "rest" &&
    current.precedingExerciseRef &&
    planExerciseNames.includes(current.precedingExerciseRef.name)
      ? current.precedingExerciseRef
      : null;
  if (restExercise && restEntryRef.current?.key !== stepKey) {
    restEntryRef.current = {
      key: stepKey,
      setNum: setForVisit(visit,
        loggedCountFor(restExercise.name, sessionSets, serverLoggedCount)).setNum,
    };
  }

  if (!current) return null;

  const upNextEx = current.kind === "rest" ? nextExerciseFor(state.steps, state.cursor.stepIndex, state.cursor.currentRound) : null;
  const upNextTarget = upNextEx ? targetOf(upNextEx, upcoming(upNextEx.name)) : null;
  const flashCountdown =
    state.status === "running" && !strengthSet && Math.ceil(shownLeft) <= 3 && shownLeft > 0;
  const density = restExercise ? "log" : "glance";

  const exerciseSteps = state.steps.filter((s) => s.kind === "exercise");
  const inCircuit = !!current.circuitId && !!current.totalRounds && current.totalRounds > 1;
  const roundLabel = inCircuit
    ? `Round ${state.cursor.currentRound} of ${current.totalRounds}`
    : current.kind === "exercise" && exerciseSteps.length > 1
      ? `${exerciseSteps.indexOf(current) + 1} of ${exerciseSteps.length}`
      : current.kind;

  // ONE-SESSION-LAYOUT: the list stays put during a set. GD-DISTANCE used to
  // hide it to make the numbers bigger; Ryan asked for the list everywhere.
  const activeSet = density === "glance" && current.kind === "exercise";

  // How much of this step is gone. An open-ended set and a finished minimum rest
  // have no end to fill towards.
  const endless = density === "glance" ? current.kind === "exercise" && !!current.holdAtEnd : holding;
  const progress = endless || current.duration_sec <= 0 ? null
    : side ? 1 - side.left / side.len : 1 - remaining / current.duration_sec;

  return (
    <SessionShell
      className={(flashCountdown ? "tint--countdown" : TINT_CLASS[current.kind]) + (activeSet ? " workout--set" : "")}
      label={roundLabel}
      clock={`Total ${formatMMSS(elapsed)}`}
      stacked={stacked}
      paused={isPaused}
      progress={progress}
      list={
        <JourneyMap
          steps={state.steps}
          // "1 × Circuit" says nothing on a mobility day; its name does.
          sections={gentle ? state.sections.map((x) => ({ ...x, title: x.title.replace(/^(\d+) × circuit$/i,
            (_m, n) => `${plan.blocks.display_name ?? "Circuit"}${n === "1" ? "" : ` × ${n}`}`) })) : state.sections}
          cursor={state.cursor}
          deferred={state.deferred}
          completion={completionMap}
          collapsed={stacked && !mapOpen}
          onToggleCollapsed={stacked ? () => setMapOpen((o) => !o) : undefined}
        />
      }
      stageClass={`workout-pane--${density}`}
      stage={{ ...swipe, children: (
        <>
          {side?.phase === "swap" && <SwitchSides name={current.exerciseRef?.name ?? current.label} left={side.left} />}
          {/* After the swap card, which covers the stage: later is on top. */}
          {isPaused && <div className="paused-badge">Paused</div>}
          <div className="workout-pane-body stage-in" key={stepKey}>
            {density === "log" && restExercise && restEntryRef.current ? (
              <RestLog
                plan={plan}
                exerciseName={restExercise.name}
                remaining={remaining}
                holding={holding}
                upNextLabel={upNext?.label ?? null}
                upNextExercise={nextExerciseFor(state.steps, state.cursor.stepIndex,
                                                state.cursor.currentRound)}
                setNum={restEntryRef.current.setNum}
                sessionSets={sessionSets}
                serverLoggedCount={serverLoggedCount}
                lastLogged={lastLogged}
                isFinisher={current.circuitId === "finisher"}
                target={targetOf(findExercise(plan, restExercise.name), restEntryRef.current.setNum)}
                nextTarget={upNextTarget}
                nextSame={restEntryRef.current.setNum < totalSetsFor(plan, restExercise.name)
                  ? targetOf(findExercise(plan, restExercise.name), restEntryRef.current.setNum + 1) : null}
                days={priorDays}
                date={todayISO}
                onLoggedSet={onLoggedSet}
                onNext={nextStep}
                onDeferNext={canDeferNext === "yes" && !gentle ? deferNext : null}
                minRest={minRest}
                restElapsed={stepElapsed}
                skipped={skippedSets.has(`${visit}:${restExercise.name}`)}
                onLogAnyway={() => setSkippedSets((s) => {
                  const n = new Set(s);
                  n.delete(`${visit}:${restExercise.name}`);
                  return n;
                })}
              />
            ) : (
              <Glance
                plan={plan}
                step={current}
                remaining={remaining}
                stepElapsed={stepElapsed}
                planExerciseNames={planExerciseNames}
                visit={visit}
                sessionSets={sessionSets}
                serverLoggedCount={serverLoggedCount}
                lastLogged={lastLogged}
                upNextExercise={nextExerciseFor(state.steps, state.cursor.stepIndex,
                                                state.cursor.currentRound)}
                target={current.kind === "exercise" ? targetOf(current.exerciseRef, visit) : upNextTarget}
                seed={todayISO}
              />
            )}
          </div>
        </>
      ) }}
      controls={<>

        {/* Outside the stage, spanning the full width in every mode, and FIVE
            FIXED SLOTS (Prev · Pause · Skip · Busy · More): a control that
            doesn't apply leaves its slot empty rather than letting its
            neighbours slide over. */}
        {density === "glance" && strengthSet && (
          <button type="button" className="btn btn--primary btn--block" onClick={nextStep} aria-label="Set done">
            Set done ✓
          </button>
        )}
        {density === "glance" && canDeferCurrent === "last" && current?.exerciseRef
          && state.deferred.includes(current.exerciseRef.name) && (
          <div className="defer-hint" data-testid="defer-hint">
            Last one this round — Skip if it stays busy
          </div>
        )}
        <div className="workout-controls">
          <button type="button" className="btn" onClick={prevStep} disabled={isFirstStepCursor(state)} aria-label="Previous step">
            ◀ Prev
          </button>
          <button type="button" className="btn" onClick={togglePause} aria-label={isPaused ? "Resume" : "Pause"}>
            {isPaused ? "▶ Resume" : "⏸ Pause"}
          </button>
          {locked ? (
            <button type="button" className="btn btn--early" onClick={startEarly} data-testid="start-early">
              {earlyAsk === stepKey ? "Sure? Start" : "Start early"}
            </button>
          ) : (
            <button type="button" className="btn" onClick={density === "glance" ? skipSet : nextStep}
                    aria-label="Skip to next">
              {minRest ? "Next ▶" : density === "log" ? "Skip rest ▶" : "Skip ▶"}
            </button>
          )}
          {density === "glance" && canDeferCurrent === "yes" && !gentle ? (
            <button type="button" className="btn btn--defer" onClick={deferCurrent}
                    data-testid="defer-current" aria-label="Machine busy — do the next exercise first">
              Busy — later
            </button>
          ) : <span className="workout-slot" aria-hidden="true" />}
          <button
            type="button"
            className="btn"
            onClick={() => setMoreOpen(true)}
            aria-label="More controls"
            aria-expanded={moreOpen}
          >
            ⋯ More
          </button>
        </div>
      </>}
    >
      {wakeHint && (
        <div className="hint-banner" role="status">
          <span>
            This browser can’t keep the screen awake. During workouts set Settings → Display &amp; Brightness →
            Auto-Lock → Never.
          </span>
          <button type="button" className="btn" onClick={() => setWakeHint(false)}>
            OK
          </button>
        </div>
      )}

      {moreOpen && (
        <>
          <div className="sheet-backdrop" onClick={() => setMoreOpen(false)} />
          <div className="sheet sheet--narrow" role="dialog" aria-modal="true" aria-label="More controls">
            <div className="more-grid">
              <button type="button" className="btn" onClick={() => { restartStep(); setMoreOpen(false); }} aria-label="Restart step">
                ↻ Restart step
              </button>
              <button type="button" className="btn" onClick={() => { restartWorkout(); setMoreOpen(false); }} aria-label="Restart workout">
                ⟲ Restart workout
              </button>
              <button type="button" className="btn" onClick={() => { setLogPanelOpen(true); setMoreOpen(false); }} aria-label="Open log panel">
                ✎ All sets
              </button>
              <button type="button" className="btn" onClick={() => toggleMuted()} aria-label="Toggle sound">
                🔈 Sound on / off
              </button>
              <button type="button" className="btn" onClick={onBackToHome} aria-label="Back to home">
                ⌂ Home
              </button>
              <button type="button" className="btn btn--danger" onClick={() => { endWorkout(); setMoreOpen(false); }} aria-label="End workout">
                End workout
              </button>
            </div>
            <button type="button" className="btn btn--ghost btn--block more-close" onClick={() => setMoreOpen(false)}>
              Close
            </button>
          </div>
        </>
      )}

      {logPanelOpen && (
        <LogPanel
          plan={plan}
          elapsed_sec={elapsed}
          sessionSets={sessionSets}
          serverLoggedCount={serverLoggedCount}
          lastLogged={lastLogged}
          hasSummary={hasSummary}
          onLoggedSet={onLoggedSet}
          onSummaryLogged={onSummaryLogged}
          onBackToTimer={() => setLogPanelOpen(false)}
          onFinish={() => onDone(elapsed)}
        />
      )}
    </SessionShell>
  );
}

// ── Helpers ──────────────────────────────────────────────────────────────

function collectExerciseNames(plan: Plan): string[] {
  const out: string[] = [];
  const b = plan.blocks;
  if (b?.type === "circuit") {
    for (const ex of Array.isArray(b.exercises) ? b.exercises : []) out.push(ex.name);
  }
  const fin = b?.finisher;
  if (fin && Array.isArray(fin.exercises)) {
    for (const ex of fin.exercises) out.push(ex.name);
  }
  return out;
}

function Glance({
  plan,
  step,
  remaining,
  stepElapsed,
  planExerciseNames,
  visit,
  sessionSets,
  serverLoggedCount,
  lastLogged,
  upNextExercise,
  target,
  seed,
}: {
  plan: Plan;
  step: Step;
  remaining: number;
  stepElapsed: number;
  planExerciseNames: string[];
  visit: number;
  sessionSets: SessionSets;
  serverLoggedCount: ServerLoggedCount;
  lastLogged: Record<string, LastLoggedEntry>;
  /** GD-REST-TILES: what a rest leads into. Null on the final rest. */
  upNextExercise: PlannedExercise | null;
  /** TODAYS-TARGET: for this set, or during a rest for the one coming up. */
  target: Target | null;
  seed: string;
}) {
  const side = sideNow(step.side_sec, step.duration_sec, remaining);
  const timeLabel = side ? SIDE_LABEL[side.phase] : "Time left";
  if (step.kind === "warmup" || step.kind === "cooldown") {
    return (
      <div className="glance-strength">
        <div className="glance-set">{step.kind === "warmup" ? "Warm up" : "Cool down"}</div>
        {step.label && <div className="glance-name">{step.label}</div>}
        {step.note && <div className="glance-desc">{step.note}</div>}
        <Figure name={step.label} mirrored={side?.phase === "second"} />
        <StageCards mode="rest" cards={[{ label: timeLabel, value: formatMMSS(side ? side.left : remaining), testId: "glance-time" }]} />
      </div>
    );
  }
  if (step.kind === "rest" && GENTLE.has(plan.session_type)) {
    return (
      <div className="glance-strength">
        <div className="glance-set">{upNextExercise ? "Next" : "Rest"}</div>
        {upNextExercise && <div className="glance-name">{upNextExercise.name}</div>}
        {upNextExercise?.notes && <div className="glance-desc">{upNextExercise.notes}</div>}
        {upNextExercise && <Figure name={upNextExercise.name} />}
        <StageCards mode="rest" cards={[{ label: "Starts in", value: formatMMSS(remaining), testId: "glance-time" }]} />
      </div>
    );
  }
  if (step.kind === "rest") {
    // GD-REST-TILES: a between-rounds rest shows the first exercise of the
    // round that follows; the final one shows nothing (upNextExercise null).
    return (
      <>
        <div className="glance-set">{step.isRoundBreak ? "Between rounds" : "Rest"}</div>
        <div className="glance-time mono" data-testid="glance-time" data-mode="rest">{formatMMSS(remaining)}</div>
        {step.label && step.label !== "Rest" && <div className="glance-desc">{step.label}</div>}
        <UpNextTiles plan={plan} exercise={upNextExercise} target={target}
                     sessionSets={sessionSets} lastLogged={lastLogged} />
      </>
    );
  }

  const ex = step.exerciseRef;
  const name = ex?.name ?? step.label;
  const isPlanExercise = !!ex && planExerciseNames.includes(ex.name);
  let setLabel: string | null = null;
  if (isPlanExercise) {
    const total = totalSetsFor(plan, name);
    const { setNum: n } = setForVisit(visit, loggedCountFor(name, sessionSets, serverLoggedCount));
    const setNum = Math.min(n, total);
    setLabel = `Set ${setNum} of ${total}`;
  }
  const load = ex?.format === "reps" && ex.target_load_lbs != null ? `${fmt(ex.target_load_lbs)} lb` : null;
  const tags = ex ? exerciseTags(ex, plan.blocks?.rpe_cap ?? null) : [];
  // GD-LAST-ROUND: today's logged sets outrank the previous session.
  const shown = isPlanExercise ? lastShownFor(name, sessionSets, lastLogged) : null;
  const last = shown?.entry ?? null;
  const openEnded = !!step.holdAtEnd;
  const capForHint = ex?.rpe_cap ?? plan.blocks?.rpe_cap ?? plan.target_rpe ?? null;
  const repsLeft = repsLeftHint(capForHint);

  // GD-DISTANCE: a strength (reps) set gets the distance layout — three tiles
  // across the top, then SET x OF y and the name, then a half-size timer.
  // The old "Last:" line and the "2×10-12" notes line are gone from this
  // screen: reps, sets and the last set now live in the tiles.
  const time = formatMMSS(openEnded ? stepElapsed : side ? side.left : remaining);
  const timeName = openEnded ? "Set time" : "Time remaining";
  // Mobility and core: no weight and no effort target, so the lifting tiles have
  // nothing to say ("BW · RPE 7"). The figure is the screen, with two cards.
  if (ex && GENTLE.has(plan.session_type)) {
    return (
      <div className="glance-strength glance-gentle" data-mode="set" data-testid="glance-gentle">
        {totalSetsFor(plan, name) > 1 && setLabel && <div className="glance-set">{setLabel}</div>}
        <div className="glance-name">{name}</div>
        {ex.notes && <div className="glance-desc">{ex.notes}</div>}
        <Figure name={name} mirrored={side?.phase === "second"} />
        <StageCards cards={[
          ...(ex.format === "reps" && ex.target_reps != null
            ? [{ label: "Reps", value: String(ex.target_reps), accent: true }] : []),
          { label: openEnded ? "Time" : timeLabel, value: time, testId: "glance-time" },
        ]} />
      </div>
    );
  }
  if (ex?.format === "reps") {
    return (
      <div className="glance-strength" data-mode="set" data-testid="glance-strength">
        <StrengthTiles reps={target?.reps ?? ex.target_reps ?? null} cap={target?.cap ?? capForHint} last={last}
                       shoot={target?.weight ?? null}
                       lastRound={shown?.round ?? null}
                       noLoad={hasNoLoad(ex, plan.blocks?.load_config)} />
        {setLabel && <div className="glance-set">{setLabel}</div>}
        <div className="glance-name">{name}</div>
        {target && <div className="glance-desc glance-coach" data-testid="coach-line">{coachLine(target, `${seed}${name}`)}</div>}
        {tags.length > 0 && <div className="glance-target glance-adjusted">{tags.join(" · ")}</div>}
        {/* Takes whatever height is left, so it can never push the tiles or the
            clock off the stage. Nothing renders without a drawing. */}
        <Figure name={name} />
        <div className="glance-time glance-time--set mono" data-testid="glance-time" aria-label={timeName}>{time}</div>
      </div>
    );
  }

  // Timed exercises (planks, holds, steady cardio): the same stage, with the
  // effort and the clock as its cards.
  return (
    <div className="glance-strength">
      {setLabel && <div className="glance-set">{setLabel}</div>}
      <div className="glance-name">{name}</div>
      {/* Steady cardio carries the intensity as its step label. */}
      {step.label !== name && <div className="glance-desc">{step.label}</div>}
      {ex?.notes && ex.notes !== step.label && <div className="glance-desc">{ex.notes}</div>}
      {tags.length > 0 && <div className="glance-target glance-adjusted">{tags.join(" · ")}</div>}
      <Figure name={name} mirrored={side?.phase === "second"} />
      <StageCards cards={[
        ...(load ? [{ label: "Weight", value: fmt(ex!.target_load_lbs!), unit: "lb" }] : []),
        ...(capForHint != null
          ? [{ label: "RPE", value: fmt(capForHint), sub: repsLeft }] : []),
        { label: openEnded ? "Time" : timeLabel, value: time, testId: "glance-time" },
      ]} />
    </div>
  );
}

function RestLog({
  plan,
  exerciseName,
  remaining,
  holding,
  upNextLabel,
  upNextExercise,
  setNum,
  sessionSets,
  serverLoggedCount,
  lastLogged,
  isFinisher,
  onLoggedSet,
  onNext,
  onDeferNext,
  minRest,
  restElapsed,
  skipped,
  onLogAnyway,
  target,
  nextTarget,
  nextSame,
  days,
  date,
}: {
  plan: Plan;
  exerciseName: string;
  remaining: number;
  holding: boolean;
  upNextLabel: string | null;
  /** GD-REST-TILES: the exercise this rest leads into — null on the final rest. */
  upNextExercise: PlannedExercise | null;
  setNum: number;
  sessionSets: SessionSets;
  serverLoggedCount: ServerLoggedCount;
  lastLogged: Record<string, LastLoggedEntry>;
  isFinisher: boolean;
  onLoggedSet: (exerciseName: string, set: SetEntry) => void;
  onNext: () => void;
  /** GD-DEFER: the next exercise's machine is busy — swap it with the one after. */
  onDeferNext: (() => void) | null;
  /** FULLBODY-ABC: this rest is a minimum with another set after it. */
  minRest: boolean;
  /** Seconds since the rest began; it keeps counting past the minimum. */
  restElapsed: number;
  /** He skipped the set this rest follows. */
  skipped: boolean;
  onLogAnyway: () => void;
  /** TODAYS-TARGET: what the set being logged was told, and the one coming up. */
  target: Target | null;
  nextTarget: Target | null;
  /** The next set of the lift being logged. */
  nextSame: Target | null;
  days: readonly SessionDayRow[];
  date: string;
}) {
  const exercise = findExercise(plan, exerciseName);
  const total = totalSetsFor(plan, exerciseName);
  const logged = loggedCountFor(exerciseName, sessionSets, serverLoggedCount);
  const thisSetLogged = logged >= setNum;
  const lastHint = lastLogged[exerciseName] ?? null;
  // COACH: a word on the set just logged. Spoken only when it is worth it and
  // nothing else is being said.
  const justDone = thisSetLogged ? sessionSets[exerciseName]?.find((s) => s.set_num === setNum) ?? null : null;
  const word = justDone && target ? afterSet(justDone, {
    record: !justDone.pain && isRecord(exerciseName, justDone, lastHint, days,
      (sessionSets[exerciseName] ?? []).filter((s) => s.set_num < setNum)),
    push: !justDone.pain && !["light", "pain", "eased"].includes(target.why),
    seed: `${date}${exerciseName}${setNum}`,
    next: nextSame,
  }) : null;
  const wordText = word?.loud ? word.text : null;
  useEffect(() => {
    if (wordText && !window.speechSynthesis?.speaking) speak(wordText);
  }, [wordText]);
  const dropped = minRest && thisSetLogged ? repsDropped(sessionSets[exerciseName]) : 0;

  return (
    <>
      <div className={`restlog-timer${holding ? " restlog-timer--over" : ""}`}>
        <div className="restlog-timer-main">
          <span className="restlog-label" data-testid="rest-label">
            {minRest ? (holding ? "Ready when you can say a full sentence" : "Muscle recovering")
              : holding ? "Rest over" : "Rest"}
          </span>
          <span className="restlog-time mono" data-testid="rest-time">
            {formatMMSS(minRest && holding ? Math.floor(restElapsed) : remaining)}
          </span>
          {/* GD-REST-TILES: the name moved into the tiles; this stays only when
              there are no tiles to carry it (a rest with nothing after it). */}
          {upNextLabel && !upNextExercise
            && <span className="restlog-next">Next: {upNextLabel}</span>}
          {onDeferNext && (
            <button type="button" className="btn btn--defer restlog-defer" onClick={onDeferNext}
                    data-testid="defer-next" aria-label={`${upNextLabel} busy — do the one after first`}>
              Busy — later
            </button>
          )}
        </div>
        <UpNextTiles plan={plan} exercise={upNextExercise} target={nextTarget}
                     sessionSets={sessionSets} lastLogged={lastLogged} />
      </div>
      {/* GD-DISTANCE: exercise notes moved here from the active set. This is
          where "log seat + pin setting" is useful — you're entering them. */}
      {/* GD-REST-TILES: the prescription is in the tiles and on the logger
          card; what is worth repeating here is the setup reminder. */}
      {/* FULLBODY-ABC: there the note is for the lift coming up ("set the safety
          stops"), which is the one he can still act on. */}
      {setupReminder((minRest ? upNextExercise : exercise)?.notes) && (
        <div className="restlog-note" data-testid="restlog-note">
          {minRest ? `${upNextExercise!.name}: ` : ""}{setupReminder((minRest ? upNextExercise : exercise)?.notes)}
        </div>
      )}
      {word && <div className="restlog-word" role="status" data-testid="coach-word">{word.text}</div>}
      {dropped >= REPS_DROP_MORE_REST && (
        <div className="restlog-more" role="status" data-testid="more-rest">
          Down {dropped} reps from your last set. Take 30 seconds more.
        </div>
      )}
      {minRest && holding && (
        <button type="button" className={`btn btn--block restlog-start${thisSetLogged || skipped ? " btn--primary" : ""}`}
                data-testid="start-next-set" onClick={onNext}>
          {thisSetLogged || skipped ? "Start next set ▶" : "Start without logging ▶"}
        </button>
      )}
      {skipped && !thisSetLogged ? (
        <div className="restlog-done restlog-skipped" data-testid="set-skipped">
          <div>Skipped {exerciseName}. Nothing was logged.</div>
          <button type="button" className="btn btn--ghost" onClick={onLogAnyway}>I did it, log it</button>
        </div>
      ) : thisSetLogged || setNum > total || !exercise ? (
        <div className="restlog-done">
          <div>
            ✓ {exerciseName} · set {Math.min(setNum, total)} of {total} logged
          </div>
          {!minRest && (
            <button type="button" className="btn btn--primary btn--block" onClick={onNext}>
              {upNextLabel ? `Next: ${upNextLabel} ▶` : "Next ▶"}
            </button>
          )}
        </div>
      ) : (
        <InlineExerciseLogger
          key={`${exerciseName}#${setNum}`}
          exercise={exercise}
          plan_id={plan.plan_id}
          loadConfig={plan.blocks?.load_config}
          week_num={plan.week_num}
          set_num={setNum}
          total_sets={total}
          prefill={withTarget(target, computePrefill(
            exerciseName,
            exercise.format,
            exercise.target_load_lbs ?? null,
            exercise.target_reps ?? null,
            heldSec(exercise),
            sessionSets,
            lastHint,
            exercise.load_from != null,
          ))}
          lastHint={lastHint}
          alreadyFullyLogged={false}
          isFinisher={isFinisher}
          onLoggedSet={onLoggedSet}
        />
      )}
    </>
  );
}

/** The card opens on what he was told to lift, not on last week's set. */
function withTarget(t: Target | null, p: ReturnType<typeof computePrefill>): ReturnType<typeof computePrefill> {
  if (!t) return p;
  // First time: no number to offer. "Back from a break" etc. all have one.
  return { ...p, weight: t.weight ?? (t.why === "first" ? null : p.weight), reps: t.reps ?? p.reps };
}

function findExercise(plan: Plan, name: string) {
  const b = plan.blocks;
  const main = b?.type === "circuit" && Array.isArray(b.exercises) ? b.exercises : [];
  const fin = b?.finisher && Array.isArray(b.finisher.exercises) ? b.finisher.exercises : [];
  return [...main, ...fin].find((e) => e.name === name) ?? null;
}

function fmt(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(1).replace(/\.0$/, "");
}
