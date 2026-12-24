import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import MusicPlayer from "../components/MusicPlayer";
import type { PointerEvent as ReactPointerEvent } from "react";
import Stepper from "../components/Stepper";
import {
  RATE_MAX,
  RATE_MIN,
  englishVoices,
  readMidCues,
  setMidCues,
  setRate,
  setVoiceURI,
  storedRate,
  storedVoiceURI,
  voicesNow,
  voicesReady,
  watchVoices,
} from "../lib/voice";
import {
  audioStatus,
  isMuted,
  speak,
  stopSpeech,
  subscribeAudio,
  toggleMuted,
  unlockAudio,
  unlockSpeech,
} from "../lib/audio";
import {
  DEFAULT_CUE_MID_SEC,
  DEFAULT_LEADIN_SEC,
  buildFlowTimeline,
  finishedKind,
  flowLogNotes,
  flowTotalSec,
  formatClock,
  initialFlowState,
  remainingInStageSec,
  remainingTotalSec,
  skipFlow,
  stepsForRound,
  tickFlow,
  validateFlow,
  type FlowEvent,
  type FlowItem,
  type FlowState,
} from "../lib/flow";
import { submitLog } from "../lib/log-queue";
import { detectSwipe } from "../lib/use-swipe";
import { acquireWakeLock, releaseWakeLock } from "../lib/wake-lock";
import { formatPlanDate } from "../lib/format";
import type { Plan, RecoveryFlowBlocks } from "../lib/types";
import BottomBar from "../components/BottomBar";
import PoseFigure, { hasPoseArt } from "../assets/poses";
import type { BarTarget } from "../lib/bottom-bar";

interface Props {
  plan: Plan;
  /** True while the flow runs full-screen (the app hides its nav). */
  onRunningChange?: (running: boolean) => void;
  /** Bottom bar (Tomorrow / Week) — on the ready screen only. */
  onNavigate?: (target: BarTarget) => void;
}

const TICK_MS = 250;

type Phase = "ready" | "running" | "done";
type LogStatus = "idle" | "ok" | "queued" | "error";

function now(): number {
  return typeof performance !== "undefined" ? performance.now() : Date.now();
}

/** YOGA-1 Recovery Flow — one Start tap, then hands-free. YOGA-4 timing:
 * the next pose is always on screen; 7 s before a hold ends, the full lead-in
 * ("Next we'll move into …"); at 0 a "Move into position" transition, its
 * length read from the seeded table, with the short cue; then the hold.
 * Switch sides and round changes keep their own screens. No tones anywhere —
 * voice only. Logs complete / partial by itself. Tap to pause (transitions
 * too). Back, Skip and End are buttons in the header (Ryan, 2026-12-23: "can
 * pause, but not skip or end"); a swipe still skips. All optional. */
// MUSIC-1: the player is mounted by the WRAPPER, not inside FlowFlow below.
// FlowScreen returns a different tree for each phase (invalid / ready / running)
// and the running tree re-renders on every step, so a player placed inside any
// of them would be torn down and reloaded -- on the ready→running transition at
// the very least, which is one tap after he starts the flow. Out here it mounts
// once per session and survives every phase change and every step.
export default function FlowScreen(props: Props) {
  return (
    <>
      <FlowRun {...props} />
      <MusicPlayer sessionType={props.plan.session_type} />
    </>
  );
}

function FlowRun({ plan, onRunningChange, onNavigate }: Props) {
  const blocks = plan.blocks as RecoveryFlowBlocks;
  const items = useMemo(() => buildFlowTimeline(blocks), [blocks]);
  const errors = useMemo(() => validateFlow(blocks), [blocks]);
  // YOGA-4: nothing doubles; round 2 differs only by the poses it drops.
  const droppedInRound2 = useMemo(() => {
    const later = new Set(stepsForRound(blocks, 2).map((s) => s.step));
    return stepsForRound(blocks, 1).filter((s) => !later.has(s.step)).map((s) => s.name);
  }, [blocks]);
  const totalSec = useMemo(() => flowTotalSec(blocks), [blocks]);
  const leadinSec = blocks.leadin_sec ?? DEFAULT_LEADIN_SEC;
  const cueMidSec = blocks.cue_mid_sec ?? DEFAULT_CUE_MID_SEC;
  const [midCues, setMidCuesState] = useState<boolean>(readMidCues);
  const midCuesRef = useRef(midCues);
  useEffect(() => { midCuesRef.current = midCues; }, [midCues]);

  // The voice list is usually empty on the first call (iOS resolves it
  // asynchronously), so wait for `voiceschanged` rather than accepting the
  // platform default and never retrying.
  const [voices, setVoices] = useState(() => englishVoices(voicesNow()));
  const [voiceURI, setVoiceURIState] = useState<string | null>(storedVoiceURI);
  const [rate, setRateState] = useState<number>(storedRate);
  useEffect(() => {
    let live = true;
    watchVoices(() => { if (live) setVoices(englishVoices(voicesNow())); });
    void voicesReady().then((v) => { if (live) setVoices(englishVoices(v)); });
    return () => { live = false; };
  }, []);

  const [phase, setPhase] = useState<Phase>("ready");
  const [state, setState] = useState<FlowState>(initialFlowState);
  const [logStatus, setLogStatus] = useState<LogStatus>("idle");
  const audio = useSyncExternalStore(subscribeAudio, audioStatus, audioStatus);

  const stateRef = useRef(state);
  const phaseRef = useRef(phase);
  const lastRef = useRef(0);
  const autoPausedRef = useRef(false);
  const partialLoggedRef = useRef(false);
  const completeLoggedRef = useRef(false);
  const [asking, setAsking] = useState(false);   // "End yoga?"
  const pointerRef = useRef<{ x: number; y: number; t: number; id: number } | null>(null);

  const commit = useCallback((s: FlowState) => {
    stateRef.current = s;
    setState(s);
  }, []);

  useEffect(() => {
    phaseRef.current = phase;
    onRunningChange?.(phase === "running");
  }, [phase, onRunningChange]);

  const log = useCallback(
    async (kind: "complete" | "partial", keepalive: boolean) => {
      const s = stateRef.current;
      const body = {
        plan_id: plan.plan_id,
        exercise: null,
        log_type: "session_summary" as const,
        sets: [{
          duration_sec: Math.round(s.elapsedMs / 1000),
          notes: flowLogNotes(kind, s.elapsedMs, totalSec),
          is_skipped: false,
        }],
      };
      const r = await submitLog(body, { keepalive });
      if (phaseRef.current === "done" || kind === "complete") setLogStatus(r.status === "error" ? "error" : r.status);
    },
    [plan.plan_id, totalSec],
  );

  /** Once, however it ended: ran out, skipped past the last pose, or End. */
  const finish = useCallback(() => {
    if (completeLoggedRef.current) return;
    completeLoggedRef.current = true;
    phaseRef.current = "done";
    setPhase("done");
    void releaseWakeLock();
    void log(finishedKind(stateRef.current.elapsedMs, totalSec), false);
  }, [log, totalSec]);

  const handleEvents = useCallback(
    (events: FlowEvent[]) => {
      for (const e of events) {
        if (e.type === "transition") {
          // Cancels anything still being said: the move cue is never talked over.
          speak(items[e.index].moveCue);
        } else if (e.type === "cuemid") {
          // One line, then silence for the rest of the hold. Off → nothing at
          // all: "helpful in week one, noise by week six" is Ryan's call, not
          // something to soften by saying it more quietly.
          if (midCuesRef.current) speak(items[e.index].cueMid ?? "");
        } else if (e.type === "leadin") {
          // Straight in, nothing sounds in front of it — the words ARE the cue.
          speak(items[e.next].leadIn);
        } else if (e.type === "done") {
          speak("Flow complete");
          finish();
        }
      }
    },
    [items, finish],
  );

  // The clock: elapsed wall time, applied in ticks. Paused time never counts.
  useEffect(() => {
    if (phase !== "running") return;
    lastRef.current = now();
    const id = window.setInterval(() => {
      const t = now();
      const dt = t - lastRef.current;
      lastRef.current = t;
      const { state: next, events } = tickFlow(items, stateRef.current, dt, leadinSec, cueMidSec);
      if (next !== stateRef.current) commit(next);
      if (events.length) handleEvents(events);
    }, TICK_MS);
    return () => window.clearInterval(id);
  }, [phase, items, leadinSec, cueMidSec, commit, handleEvents]);

  // Closing or backgrounding mid-flow logs a partial and pauses; coming back
  // resumes on its own.
  useEffect(() => {
    function away() {
      if (phaseRef.current !== "running") return;
      const s = stateRef.current;
      if (s.done) return;
      if (!partialLoggedRef.current && s.elapsedMs >= 1000) {
        partialLoggedRef.current = true;
        void log("partial", true);
      }
      if (!s.paused) {
        autoPausedRef.current = true;
        commit({ ...s, paused: true });
        stopSpeech();
      }
    }
    function back() {
      if (phaseRef.current !== "running" || !autoPausedRef.current) return;
      autoPausedRef.current = false;
      lastRef.current = now();
      commit({ ...stateRef.current, paused: false });
    }
    function onVisibility() {
      if (document.visibilityState === "hidden") away();
      else back();
    }
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", away);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", away);
    };
  }, [commit, log]);

  useEffect(() => () => {
    stopSpeech();
    void releaseWakeLock();
  }, []);

  function start() {
    // Inside the tap: iOS unlocks audio, speech and the wake lock only here.
    void unlockAudio();
    unlockSpeech();
    void acquireWakeLock();
    const s = initialFlowState();
    commit(s);
    setPhase("running");
    // "We'll begin with seated meditation for 60 seconds." — then the first
    // transition gets you into position.
    speak(items[0].leadIn);
  }

  function togglePause() {
    const s = stateRef.current;
    if (s.done) return;
    autoPausedRef.current = false;
    lastRef.current = now();
    if (!s.paused) stopSpeech();
    commit({ ...s, paused: !s.paused });
  }

  function askEnd() {
    if (!stateRef.current.paused) togglePause();
    setAsking(true);
  }

  function keepGoing() {
    setAsking(false);
    if (stateRef.current.paused) togglePause();
  }

  function skip(dir: 1 | -1) {
    const { state: next, events } = skipFlow(items, stateRef.current, dir);
    lastRef.current = now();
    commit(next);
    handleEvents(events);
  }

  function onPointerDown(e: ReactPointerEvent<HTMLElement>) {
    if ((e.target as HTMLElement).closest?.("[data-no-swipe]")) {
      pointerRef.current = null;
      return;
    }
    pointerRef.current = { x: e.clientX, y: e.clientY, t: e.timeStamp, id: e.pointerId };
  }

  function onPointerUp(e: ReactPointerEvent<HTMLElement>) {
    const p = pointerRef.current;
    pointerRef.current = null;
    if (!p || p.id !== e.pointerId) return;
    const dx = Number.isFinite(e.clientX - p.x) ? e.clientX - p.x : 0;
    const dy = Number.isFinite(e.clientY - p.y) ? e.clientY - p.y : 0;
    const dir = detectSwipe(dx, dy, e.timeStamp - p.t);
    if (dir) skip(dir === "left" ? 1 : -1);
    else if (Math.abs(dx) < 20 && Math.abs(dy) < 20) togglePause();
  }

  if (errors.length > 0) {
    return (
      <div className="screen screen--center" data-testid="flow-invalid">
        <div className="h1">Recovery Flow can't run</div>
        <div className="h2 dim">The plan failed the side check:</div>
        <ul className="list">{errors.map((e) => <li key={e}>{e}</li>)}</ul>
      </div>
    );
  }

  if (phase === "ready") {
    return (
      <div className="screen flow-ready" data-testid="flow-ready">
        <div className="meta">{formatPlanDate(plan)}</div>
        <div className="h1">{blocks.display_name || "Recovery Flow"}</div>
        <div className="h2 dim">
          {formatClock(totalSec)} · {blocks.rounds} round{blocks.rounds === 1 ? "" : "s"}
          {blocks.location ? ` · ${blocks.location}` : ""}
        </div>
        {/* YOGA-5. Deliberately on the ready screen and nowhere else: these
            get set once and then left alone, and nothing here should be
            reachable mid-flow when Ryan's hands are on the mat. */}
        <section className="flow-settings" data-testid="flow-settings" aria-label="Voice">
          {/* Every control here is one of the app's own touch components —
              no <select>, no range slider, no checkbox. This app is driven
              with sweaty hands on an iPad, so it never raises the iOS
              keyboard or picker and every target is >= 56 px. */}
          <button
            type="button" className="btn flow-setting-btn" data-testid="voice-picker"
            onClick={() => {
              // Tap to cycle: Automatic, then each English voice, preferred
              // ones first. Set once and left alone, so cycling beats a modal.
              const order: (string | null)[] = [null, ...voices.map((v) => v.voiceURI)];
              const next = order[(order.indexOf(voiceURI) + 1) % order.length] ?? null;
              setVoiceURIState(next);
              setVoiceURI(next);
            }}
          >
            Voice: {voices.find((v) => v.voiceURI === voiceURI)?.name ?? "Automatic"}
          </button>

          {/* Speed as a whole percentage: the shared Stepper rounds to one
              decimal (it is built for 2.5 lb weight steps), so a 0.85 rate
              would show as "0.8" and ±0.05 could never land on 0.85 again.
              85 % in steps of 5 is exact. */}
          <Stepper
            label="Speed" unit="%" value={Math.round(rate * 100)} step={5}
            min={Math.round(RATE_MIN * 100)} max={Math.round(RATE_MAX * 100)}
            onChange={(v) => { if (v != null) setRateState(setRate(v / 100)); }}
          />

          <button
            type="button" className="btn flow-setting-btn" data-testid="midcue-toggle"
            aria-pressed={midCues}
            onClick={() => setMidCuesState(setMidCues(!midCues))}
          >
            Cues during holds: {midCues ? "On" : "Off"}
          </button>
        </section>

        <ol className="flow-list">
          {items.filter((i) => i.kind !== "pose" || i.round === 1).map((i, n) => (
            <li key={n}>
              <span className="flow-thumb-slot" aria-hidden="true">
                <PoseFigure name={i.name} side={i.side} className="pose-thumb" />
              </span>
              <span className="flow-list-title">{i.title}</span>
              <span className="mono dim">{formatClock(i.duration_sec)}</span>
            </li>
          ))}
          <li className="dim">
            Round 2: same order
            {droppedInRound2.length > 0 && <>, without {droppedInRound2.join(", ").toLowerCase()}</>}
          </li>
        </ol>
        <div className="desc">
          Hands-free after Start: it announces each pose, gives you time to move into it,
          switches sides and logs itself. Voice only — no tones.
        </div>

        <BottomBar view="today" start={{ label: "Start", onStart: start }} onNavigate={onNavigate ?? (() => {})} />
      </div>
    );
  }

  if (phase === "done") {
    return (
      <div className="screen screen--center flow-done" data-testid="flow-done">
        <div className="h1">
          {blocks.display_name || "Recovery Flow"}{" "}
          {finishedKind(state.elapsedMs, totalSec) === "complete" ? "complete" : "ended early"}
        </div>
        <div className="h2 dim">
          {Math.floor(state.elapsedMs / 60000)} min
          {finishedKind(state.elapsedMs, totalSec) === "partial" && " · under half, so it doesn't count as done"}
        </div>
        <div className="desc" data-testid="flow-log-status">
          {logStatus === "ok" ? "Logged ✓"
            : logStatus === "queued" ? "Saved offline ✓ — will sync"
            : logStatus === "error" ? "Couldn't log — Artemis will still see the day"
            : "Logging…"}
        </div>
      </div>
    );
  }

  const item: FlowItem = items[state.index];
  const next = items[state.index + 1] ?? null;
  const moving = state.stage === "transition";
  const secLeft = remainingInStageSec(items, state);
  const roundLabel = item.kind === "pose"
    ? `Round ${item.round}/${item.totalRounds}`
    : item.kind === "pre" ? "Before round 1" : "Close";

  return (
    <div
      className={`screen flow-run${state.paused ? " flow-run--paused" : ""}${moving ? " flow-run--moving" : ""}`}
      data-testid="flow-run"
      data-index={state.index}
      data-stage={state.stage}
      onPointerDown={onPointerDown}
      onPointerUp={onPointerUp}
      onPointerCancel={() => { pointerRef.current = null; }}
    >
      <div className="flow-head">
        <span className="flow-round" data-testid="flow-round">{roundLabel}</span>
        <span className="mono dim">{formatClock(remainingTotalSec(items, state))} left</span>
        <div className="flow-controls" data-no-swipe onPointerUp={(e) => e.stopPropagation()}>
          <button type="button" className="btn" aria-label="Previous pose" disabled={state.index === 0}
                  onClick={() => skip(-1)}>◀ Back</button>
          <button type="button" className="btn" aria-label="Skip this pose" onClick={() => skip(1)}>Skip ▶</button>
          <button type="button" className="btn" aria-label="End yoga" onClick={askEnd}>End</button>
        {audio !== "unsupported" && (
          <button
            type="button"
            className="badge badge--button flow-mute"
            data-no-swipe
            onPointerUp={(e) => e.stopPropagation()}
            onClick={() => { toggleMuted(); if (isMuted()) stopSpeech(); }}
            aria-label={isMuted() ? "Muted — tap for sound" : "Sound on — tap to mute"}
          >
            {isMuted() ? "🔇" : "🔊"}
          </button>
        )}
        </div>
      </div>

      <div className={`flow-body${hasPoseArt(item.name) ? " flow-body--figure" : ""}`}
           data-testid="flow-body">
        {/* The figure's box is sized by CSS before it paints, and the SVG is
            inline (nothing to load), so the text never moves under it. */}
        <PoseFigure name={item.name} side={item.side} className="flow-figure" />
        <div className="flow-text">
          {item.step && <div className="flow-step mono dim">Step {item.step}</div>}
          <div className="flow-name" data-testid="flow-name">{item.name}</div>
          {item.sideLabel && (
            <div className="flow-side" data-testid="flow-side">{item.sideLabel}</div>
          )}
          {/* YOGA-5: the display spelling, smaller, under the English name and
              side. The voice says the phonetic form, which is never shown. */}
          {item.sanskrit && (
            <div className="flow-sanskrit" data-testid="flow-sanskrit">{item.sanskrit}</div>
          )}
          {/* Keeps its line during the hold (just hidden) so the name and
              figure don't jump when the transition ends. */}
          <div className={`flow-move${moving ? "" : " flow-move--idle"}`}
               data-testid={moving ? "flow-move" : undefined} aria-hidden={!moving}>
            Move into position
          </div>
          <div className={`flow-clock mono${moving ? " flow-clock--moving" : ""}`}
               data-testid="flow-clock">
            {moving ? secLeft : formatClock(secLeft)}
          </div>
          {item.cue && <div className="flow-cue">{item.cue}</div>}
          {item.easier && <div className="flow-easier">Easier: {item.easier}</div>}
        </div>
      </div>

      {/* Always there — for the whole hold and the transition — so it never
          appears or disappears mid-pose. */}
      <div className="flow-next" data-testid="flow-next">
        {next ? (
          <>
            <span className="flow-next-thumb-slot" aria-hidden="true">
              <PoseFigure name={next.name} side={next.side} className="pose-thumb flow-next-thumb" />
            </span>
            <span data-testid="flow-next-title">Next: {next.title}</span>
          </>
        ) : (
          <span data-testid="flow-next-title">Last one — the flow ends after this</span>
        )}
      </div>

      {moving && item.switchBefore && (
        <div className="flow-switch" data-testid="flow-switch" role="status">
          <div className="flow-switch-title">Switch sides</div>
          <PoseFigure name={item.name} side={item.side} className="flow-switch-figure" />
          <div className="flow-switch-next">{item.name} · {item.sideLabel}</div>
          <div className="flow-move">Move into position · <span className="mono">{secLeft}</span></div>
        </div>
      )}
      {moving && item.roundStart && (
        <div className="flow-switch flow-roundcard" data-testid="flow-round-change" role="status">
          <div className="flow-switch-title">Round {item.round}</div>
          <PoseFigure name={item.name} side={item.side} className="flow-switch-figure" />
          <div className="flow-switch-next">{item.title}</div>
          <div className="flow-move">Move into position · <span className="mono">{secLeft}</span></div>
        </div>
      )}
      {asking ? (
        <div className="flow-paused flow-ask" data-testid="flow-ask" role="dialog" aria-label="End yoga?"
             data-no-swipe onPointerUp={(e) => e.stopPropagation()}>
          <div>End here?</div>
          <div className="flow-ask-row">
            <button type="button" className="btn" onClick={keepGoing}>Keep going</button>
            <button type="button" className="btn btn--primary" onClick={() => { stopSpeech(); finish(); }}>End and save</button>
          </div>
        </div>
      ) : state.paused && (
        <div className="flow-paused" data-testid="flow-paused">Paused — tap to resume</div>
      )}
    </div>
  );
}
