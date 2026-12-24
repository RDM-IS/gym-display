import { useState } from "react";
import { CARDIO_ORDER } from "../lib/coach";
import Stepper from "../components/Stepper";
import { STEADY_NAME, steadyPlan } from "../lib/sprints";
import type { Plan } from "../lib/types";
import type { SteadyMachine } from "../lib/week-program";

const MACHINES: { key: SteadyMachine; label: string }[] = [
  { key: "row", label: "Row" }, { key: "bike", label: "Bike" }, { key: "treadmill", label: "Walk" },
  { key: "run", label: "Run" }];

/** STEADY: machine, minutes, Start. One easy pace the whole way. */
export default function SteadyScreen({ minutes = 40, machine = null, today, onStart }: {
  minutes?: number; machine?: SteadyMachine | null; today: string; onStart: (p: Plan) => void;
}) {
  const [on, setOn] = useState<SteadyMachine>(machine ?? "row");
  const [min, setMin] = useState(minutes);
  const [rate, setRate] = useState(20);
  return (
    <div className="screen screen--scroll rc-ready" data-testid="steady-ready">
      <div className="h1">{STEADY_NAME[on]}</div>
      <p className="desc">{CARDIO_ORDER.steady}</p>
      <div className="chip-row chip-row--flags" role="group" aria-label="Machine">
        {MACHINES.map((m) => (
          <button key={m.key} type="button" className={`chip${on === m.key ? " chip--on" : ""}`}
                  aria-pressed={on === m.key} onClick={() => setOn(m.key)}>{m.label}</button>
        ))}
      </div>
      <div className="sprint-rows">
        <section className="sprint-row" aria-label="Settings">
          <Stepper label="Minutes" value={min} step={5} min={10} max={120}
                   onChange={(v) => { if (v != null) setMin(v); }} />
          {on === "row" && (
            <Stepper label="Pace" unit="spm" value={rate} step={1} min={14} max={30}
                     onChange={(v) => { if (v != null) setRate(v); }} />
          )}
        </section>
      </div>
      <p className="desc">
        {on === "treadmill"
          ? "Walk, with the incline up. If you can't say a full sentence, lower it."
          : "One easy pace. If you can't say a full sentence, slow down."}
      </p>
      <button type="button" className="btn btn--primary btn--block rc-start" data-testid="steady-start"
              onClick={() => onStart(steadyPlan(on, min, today, rate))}>Start</button>
    </div>
  );
}
