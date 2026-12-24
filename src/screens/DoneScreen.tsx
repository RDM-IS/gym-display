import { heldSec } from "../lib/sides";
import { useMemo, useReducer, useState } from "react";
import InlineExerciseLogger from "../components/InlineExerciseLogger";
import GentleSummary from "../components/GentleSummary";
import { GENTLE, movesDone, movesNeeded } from "../lib/gentle";
import CardioFinishCard from "../components/CardioFinishCard";
import { cardioExerciseName, isCardioPlan } from "../lib/cardio-finish";
import RpeChips from "../components/RpeChips";
import NotesField from "../components/NotesField";
import { STRENGTH_TYPES } from "../lib/format";
import { submitLog } from "../lib/log-queue";
import { formatMMSS } from "../lib/timer";
import {
  computePrefill,
  loggedCountFor,
  totalSetsFor,
  type ServerLoggedCount,
  type SessionSets,
  type SetEntry,
} from "../lib/log-state";
import type {
  LoadConfigByClass,
  LastLoggedEntry,
  LogExerciseIn,
  Plan,
  PlannedExercise,
} from "../lib/types";

interface Props {
  plan: Plan;
  total_elapsed_sec: number;
  sessionSets: SessionSets;
  serverLoggedCount: ServerLoggedCount;
  lastLogged: Record<string, LastLoggedEntry>;
  hasSummary: boolean;
  onLoggedSet: (exerciseName: string, set: SetEntry) => void;
  onSummaryLogged: () => void;
  onBack: () => void;
}

interface UnloggedSlot {
  exercise: PlannedExercise;
  set_num: number;
  total_sets: number;
  is_finisher: boolean;
}

/** Walk the plan and return every planned set that has no logged entry yet. */
function collectUnloggedSlots(
  plan: Plan,
  sessionSets: SessionSets,
  serverLoggedCount: ServerLoggedCount,
): UnloggedSlot[] {
  const out: UnloggedSlot[] = [];
  const b = plan.blocks;
  const pushFor = (ex: PlannedExercise, is_finisher: boolean) => {
    const total = totalSetsFor(plan, ex.name);
    const logged = loggedCountFor(ex.name, sessionSets, serverLoggedCount);
    for (let n = logged + 1; n <= total; n++) {
      out.push({ exercise: ex, set_num: n, total_sets: total, is_finisher });
    }
  };
  if (b?.type === "circuit") {
    for (const ex of Array.isArray(b.exercises) ? b.exercises : []) pushFor(ex, false);
  }
  const fin = b?.finisher;
  if (fin && Array.isArray(fin.exercises)) {
    for (const ex of fin.exercises) pushFor(ex, true);
  }
  return out;
}

export default function DoneScreen({
  plan,
  total_elapsed_sec,
  sessionSets,
  serverLoggedCount,
  lastLogged,
  hasSummary,
  onLoggedSet,
  onSummaryLogged,
  onBack,
}: Props) {
  const unlogged = useMemo(
    () => collectUnloggedSlots(plan, sessionSets, serverLoggedCount),
    [plan, sessionSets, serverLoggedCount],
  );

  const [adding, setAdding] = useState(false);
  const moves = useMemo(() => (GENTLE.has(plan.session_type) ? movesDone(plan, sessionSets, serverLoggedCount) : null),
    [plan, sessionSets, serverLoggedCount]);
  const anyLogged = Object.values(sessionSets).some((a) => a.length > 0)
    || Object.values(serverLoggedCount).some((n) => n > 0);
  const allLogged = unlogged.length === 0;

  return (
    <div className="screen screen--scroll done-screen">
      <header className="done-header">
        <div className="h1">{moves && moves.done < movesNeeded(moves.total) ? "Ended early"
          : hasSummary ? "Workout Complete" : "Nice work"}</div>
        <div className="done-elapsed mono">{formatMMSS(total_elapsed_sec)}</div>
        <div className="done-meta">
          {moves ? `${moves.done} of ${moves.total} moves done.` : allLogged
            ? "All sets logged."
            : `${unlogged.length} ${unlogged.length === 1 ? "set" : "sets"} not logged. That's fine to leave.`}
        </div>
      </header>

      <section className="done-section">
        <h2 className="section-title">Session summary</h2>
        {moves ? (
          <GentleSummary plan={plan} moves={moves} elapsed_sec={total_elapsed_sec} onLogged={onSummaryLogged} onEnd={onBack} />
        ) : isCardioPlan(plan) && loggedCountFor(cardioExerciseName(plan), sessionSets, serverLoggedCount) === 0 ? (
          <CardioFinishCard
            plan={plan}
            elapsed_sec={total_elapsed_sec}
            hasSummary={hasSummary}
            onLoggedSet={onLoggedSet}
            onSummaryLogged={onSummaryLogged}
          />
        ) : (
          <SummaryCard plan_id={plan.plan_id} hasSummary={hasSummary}
            countsAlone={anyLogged || !STRENGTH_TYPES.has(plan.session_type)}
            onSummaryLogged={onSummaryLogged} onEnd={onBack} />
        )}
      </section>

      {!allLogged && !moves && (
        <section className="done-section">
          <button type="button" className="btn btn--block" aria-expanded={adding} data-testid="add-unlogged"
                  onClick={() => setAdding((v) => !v)}>
            {adding ? "Hide" : "Add"} the {unlogged.length} unlogged {unlogged.length === 1 ? "set" : "sets"}
          </button>
          {adding && <div className="done-unlogged-grid">
            {unlogged.map((slot) => (
              <UnloggedSlotCard
                key={`${slot.exercise.name}#${slot.set_num}`}
                slot={slot}
                plan_id={plan.plan_id}
                week_num={plan.week_num}
                loadConfig={plan.blocks?.load_config}
                sessionSets={sessionSets}
                lastLogged={lastLogged[slot.exercise.name] ?? null}
                onLoggedSet={onLoggedSet}
              />
            ))}
          </div>}
        </section>
      )}

      <footer className="done-footer">
        <button type="button" className="btn btn--ghost btn--block" onClick={onBack}>
          Back to start
        </button>
      </footer>
    </div>
  );
}

// One card per unlogged set. A set he leaves alone writes nothing at all: rows
// marked "skipped" used to come back as his last session (2026-12-23).
function UnloggedSlotCard({
  slot,
  plan_id,
  week_num,
  loadConfig,
  sessionSets,
  lastLogged,
  onLoggedSet,
}: {
  slot: UnloggedSlot;
  plan_id: number;
  week_num: number;
  /** LOCATION-1: the row's load config, so the logger offers this gym's
   * weights rather than saying it has none. */
  loadConfig?: LoadConfigByClass | null;
  sessionSets: SessionSets;
  lastLogged: LastLoggedEntry | null;
  onLoggedSet: (exerciseName: string, set: SetEntry) => void;
}) {
  const prefill = computePrefill(
    slot.exercise.name,
    slot.exercise.format,
    slot.exercise.target_load_lbs ?? null,
    slot.exercise.target_reps ?? null,
    heldSec(slot.exercise),
    sessionSets,
    lastLogged,
    slot.exercise.load_from != null,
  );

  return (
    <div className="done-unlogged-cell">
      <InlineExerciseLogger
        key={`${slot.exercise.name}#${slot.set_num}`}
        exercise={slot.exercise}
        plan_id={plan_id}
        loadConfig={loadConfig}
        week_num={week_num}
        set_num={slot.set_num}
        total_sets={slot.total_sets}
        prefill={prefill}
        lastHint={lastLogged}
        alreadyFullyLogged={false}
        isFinisher={slot.is_finisher}
        onLoggedSet={onLoggedSet}
      />
    </div>
  );
}

interface SummaryState {
  rpe: number | null;
  notes: string;
  status: "idle" | "saving" | "ok" | "error";
  error: string | null;
}

type SummaryAction =
  | { type: "set_rpe"; v: number | null }
  | { type: "set_notes"; v: string }
  | { type: "save_start" }
  | { type: "save_ok" }
  | { type: "save_err"; message: string };

function summaryReducer(s: SummaryState, a: SummaryAction): SummaryState {
  switch (a.type) {
    case "set_rpe":    return { ...s, rpe: a.v, status: "idle", error: null };
    case "set_notes":  return { ...s, notes: a.v, status: "idle", error: null };
    case "save_start": return { ...s, status: "saving", error: null };
    case "save_ok":    return { ...s, status: "ok", error: null };
    case "save_err":   return { ...s, status: "error", error: a.message };
  }
}

/** One button ends the workout. It records the session if there is anything to
 * record. A strength session with no set, no RPE and no note writes nothing: it
 * would count as a strength day. Other sessions are recorded by finishing. */
function SummaryCard({
  plan_id,
  hasSummary,
  countsAlone,
  onSummaryLogged,
  onEnd,
}: {
  plan_id: number;
  hasSummary: boolean;
  countsAlone: boolean;
  onSummaryLogged: () => void;
  onEnd: () => void;
}) {
  const [s, dispatch] = useReducer(summaryReducer, { rpe: null, notes: "", status: "idle", error: null });
  const isDone = hasSummary || s.status === "ok";

  const nothing = !countsAlone && s.rpe == null && !s.notes.trim();

  async function save() {
    if (isDone || nothing) { onEnd(); return; }
    dispatch({ type: "save_start" });
    const body: LogExerciseIn = {
      plan_id,
      log_type: "session_summary",
      sets: [{ rpe_actual: s.rpe ?? null }],
      notes: s.notes.trim() || null,
    };
    const r = await submitLog(body);
    if (r.status === "error") {
      dispatch({ type: "save_err", message: r.message });
      return;
    }
    dispatch({ type: "save_ok" });
    onSummaryLogged();
    onEnd();
  }

  return (
    <div className={`log-card log-summary${isDone ? " log-card--done" : ""}`}>
      <div className="log-card-head">
        <div className="log-card-name">
          Overall RPE{isDone && <span className="log-check"> ✓</span>}
        </div>
      </div>
      <RpeChips
        label="Overall RPE"
        value={s.rpe}
        disabled={isDone}
        onChange={(v) => dispatch({ type: "set_rpe", v })}
      />
      <NotesField value={s.notes} onChange={(v) => dispatch({ type: "set_notes", v })} disabled={isDone} />
      {nothing && !isDone && <p className="desc dim" data-testid="nothing-logged">Nothing logged, so nothing will be saved.</p>}
      {s.status === "error" && s.error && <div className="log-error">{s.error}</div>}
      <button
        type="button"
        className="log-save log-finish"
        onClick={save}
        disabled={s.status === "saving"}
      >
        {s.status === "saving" ? "Saving…" : "End workout"}
      </button>
    </div>
  );
}
