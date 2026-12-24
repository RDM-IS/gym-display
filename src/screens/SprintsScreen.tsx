import { useEffect, useMemo, useState } from "react";
import { CARDIO_ORDER } from "../lib/coach";
import Stepper from "../components/Stepper";
import { unlockAudio, unlockSpeech } from "../lib/audio";
import { ownerOf, type RestMode } from "../lib/row-circuit";
import { cleanSprints, lastSprints, openingSprints, rememberSprints, SHORT_SPRINTS, SPRINT_LIMITS,
         sprintPrescription, sprintTotalSec } from "../lib/sprints";
import type { SprintPlan } from "../lib/week-program";
import { acquireWakeLock } from "../lib/wake-lock";
import { RunScreen } from "./RowCircuitScreen";

const clock = (sec: number) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;

/** SPRINTS: two times, two paces, a round count, Start. */
export default function SprintsScreen({ plan = null, onRunningChange, onExit }: {
  plan?: SprintPlan | null;
  onRunningChange?: (running: boolean) => void;
  onExit?: () => void;
}) {
  const [s, setS] = useState<SprintPlan>(() => openingSprints(plan, lastSprints()));
  const [restMode, setRestMode] = useState<RestMode>("easy");
  const [phase, setPhase] = useState<"ready" | "running" | "done">("ready");
  const rx = useMemo(() => sprintPrescription(s), [s]);
  const owner = useMemo(() => ownerOf(rx), [rx]);
  useEffect(() => { onRunningChange?.(phase === "running"); }, [phase, onRunningChange]);
  useEffect(() => () => onRunningChange?.(false), [onRunningChange]);

  const set = (k: keyof SprintPlan) => (v: number | null) => {
    if (v != null) setS((cur) => cleanSprints({ ...cur, [k]: v }, cur));
  };

  if (phase !== "ready") {
    return <RunScreen rx={rx} lever="repeat" restMode={restMode} owner={owner}
                      onDone={() => setPhase("done")} done={phase === "done"} onExit={onExit} />;
  }
  const [tLo, tHi] = SPRINT_LIMITS.time;
  return (
    <div className="screen screen--scroll rc-ready" data-testid="sprints-ready">
      <div className="h1">Row sprints</div>
      <div className="h2 dim" data-testid="sprints-total">
        {clock(sprintTotalSec(s))} total · {s.rounds} × {clock(s.hard_sec)} hard
      </div>
      <p className="desc" data-testid="sprint-order">{CARDIO_ORDER.sprints}</p>
      <div className="sprint-rows">
        <section className="sprint-row" aria-label="Recovery">
          <h2 className="section-title">Recovery</h2>
          <Stepper label="Time" value={s.easy_sec} step={15} min={tLo} max={tHi} format={clock} onChange={set("easy_sec")} />
          <Stepper label="Recovery pace" unit="spm" value={s.easy_rate} step={1}
            min={SPRINT_LIMITS.easy_rate[0]} max={SPRINT_LIMITS.easy_rate[1]} onChange={set("easy_rate")}
            disabled={restMode === "stopped"} />
        </section>
        <section className="sprint-row" aria-label="Sprint">
          <h2 className="section-title">Sprint</h2>
          <Stepper label="Time" value={s.hard_sec} step={15} min={tLo} max={tHi} format={clock} onChange={set("hard_sec")} />
          <Stepper label="Sprint pace" unit="spm" value={s.hard_rate} step={1}
            min={SPRINT_LIMITS.hard_rate[0]} max={SPRINT_LIMITS.hard_rate[1]} onChange={set("hard_rate")} />
        </section>
        <section className="sprint-row" aria-label="Rounds">
          <h2 className="section-title">Rounds</h2>
          <Stepper label="Rounds" value={s.rounds} step={1} min={SPRINT_LIMITS.rounds[0]}
            max={SPRINT_LIMITS.rounds[1]} onChange={set("rounds")} />
        </section>
      </div>
      <div className="chip-row chip-row--flags">
        <button type="button" className="chip flag-chip" data-testid="sprints-short" onClick={() => setS(SHORT_SPRINTS)}>
          Short: 10 × 1:00 at 32
        </button>
        {plan && (
          <button type="button" className="chip flag-chip" onClick={() => setS(cleanSprints(plan))}>This week's plan</button>
        )}
        <button type="button" className="chip flag-chip" data-testid="sprints-restmode"
                onClick={() => setRestMode((m) => (m === "easy" ? "stopped" : "easy"))}>
          Recovery: {restMode === "easy" ? "easy rowing" : "stopped"}
        </button>
      </div>
      <p className="desc">
        5:00 easy to warm up, then sprints, then 3:00 easy. Hard means a few words at a time, not all out.
        Start a Rowing workout on your watch, then Start.
      </p>
      <button type="button" className="btn btn--primary btn--block rc-start" data-testid="sprints-start"
        onClick={() => {
          // Inside the tap: iOS unlocks audio, speech and the wake lock only here.
          void unlockAudio();
          unlockSpeech();
          void acquireWakeLock();
          rememberSprints(s);
          setPhase("running");
        }}>Start</button>
    </div>
  );
}
