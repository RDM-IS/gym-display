import { createContext, useContext, useEffect, useState } from "react";
import { fetchLastLogged, fetchSessions } from "../lib/api";
import { coachLine } from "../lib/coach";
import { isRangeLift, targetFor, type Target } from "../lib/target";
import { totalSetsFor } from "../lib/log-state";
import { holdWords } from "../lib/sides";
import type {
  CircuitBlocks,
  Finisher,
  IntervalsBlocks,
  LastLoggedEntry,
  SessionDayRow,
  MobilityBlocks,
  Plan,
  PlannedExercise,
  SteadyBlocks,
  SessionZones,
  WalkBlocks,
} from "../lib/types";
import { assertNeverBlock } from "../lib/types";
import { dedupe, displayTitle, formatEstimate, formatPlanDate } from "../lib/format";
import { easyZoneText, extraLabel, workZoneText } from "../lib/zones";
import { adjustmentOf, exerciseSets, exerciseTags } from "../lib/adjustment";
import { segmentRounds, segmentsInUse } from "../lib/segments";
import { setupReminder } from "../lib/set-notes";
import AdjustmentBanner from "../components/AdjustmentBanner";
import BottomBar from "../components/BottomBar";
import type { BarTarget } from "../lib/bottom-bar";

interface Props {
  plan: Plan;
  interrupted: boolean;
  onStart: () => void;
  onNavigate?: (target: BarTarget) => void;
  /** FULLBODY-ABC: swap a lift for its listed alternative. */
  onSwap?: (name: string) => void;
}

type History = { last: Record<string, LastLoggedEntry>; days: SessionDayRow[] };

/** TODAYS-TARGET on Setup: opening weight for each Full Body lift, so the rack
 * can be loaded before Start. Empty until the history is in, and stays empty if
 * it can't be read: no number is better than a wrong one. */
function useTargets(plan: Plan): ReadonlyMap<string, Target> {
  const lifts = plan.blocks?.type === "circuit" ? (plan.blocks.exercises ?? []).filter(isRangeLift) : [];
  const names = lifts.flatMap((e) => [e.name, ...(e.alt ? [e.alt.name] : [])]).sort().join(",");
  const [h, setH] = useState<History | null>(null);
  useEffect(() => {
    if (!names) return;
    let live = true;
    void Promise.all([fetchLastLogged(names.split(",")), fetchSessions(30)]).then(([l, s]) => {
      if (live && l.status === "ok") {
        setH({ last: l.data.by_exercise ?? {}, days: s.status === "ok" ? s.data.days ?? [] : [] });
      }
    });
    return () => { live = false; };
  }, [names]);
  const out = new Map<string, Target>();
  if (h) for (const ex of lifts) {
    const t = targetFor({ plan, ex, setNum: 1, total: totalSetsFor(plan, ex.name), date: plan.plan_date,
                          last: h.last[ex.name] ?? null, today: [], days: h.days });
    if (t) out.set(ex.name, t);
  }
  return out;
}

const Targets = createContext<ReadonlyMap<string, Target>>(new Map());

const targetWords = (t: Target) =>
  t.weight != null ? `${t.weight === 0 ? "empty bar" : `${t.weight} lb`} × ${t.reps}` : t.why === "first" ? "first time, pick a weight" : `${t.reps} reps`;

export default function SetupScreen({ plan, interrupted, onStart, onNavigate, onSwap }: Props) {
  const equipment = dedupe(plan.blocks?.equipment ?? undefined);
  const setupNotes = dedupe(plan.blocks?.setup_notes ?? undefined);
  const targets = useTargets(plan);
  // One thing to beat: the first lift's.
  const [lead] = targets;

  return (
    <div className="screen setup">
      <header className="setup-head">
        <div className="meta">{formatPlanDate(plan)}</div>
        <div className="h1">{displayTitle(plan)}</div>
        <div className="meta">
          {formatEstimate(plan.est_duration_min)} · Phase {plan.phase} · Week {plan.week_num} · RPE {plan.target_rpe}
        </div>
      </header>

      {adjustmentOf(plan) && <AdjustmentBanner adjustment={adjustmentOf(plan)!} />}

      {interrupted && (
        <div className="banner">Workout was interrupted. Start over from the beginning.</div>
      )}

      <div className="setup-scroll">
        {lead && (
          <Section title="Today's order">
            <div className="list setup-order" data-testid="setup-order">
              <strong>{lead[0]}: {targetWords(lead[1])}.</strong> {coachLine(lead[1], `${plan.plan_date}${lead[0]}`)}
            </div>
          </Section>
        )}
        {equipment.length > 0 && (
          <Section title="Equipment">
            <ul className="list list--chips">
              {equipment.map((e) => <li key={e}>{e}</li>)}
            </ul>
          </Section>
        )}

        {setupNotes.length > 0 && (
          <Section title="Setup notes">
            <ul className="list">
              {setupNotes.map((n) => <li key={n}>· {n}</li>)}
            </ul>
          </Section>
        )}

        <Targets.Provider value={targets}>
        <BlockDetail blocks={plan.blocks} sessionRpe={plan.blocks?.rpe_cap ?? null} onSwap={onSwap} />
        </Targets.Provider>
        {plan.blocks?.mobility_min ? (
          <Section title={`Mobility — ${plan.blocks.mobility_min} min`}>
            <div className="list">{(plan.blocks.mobility_focus ?? []).join(", ") || "general"}</div>
          </Section>
        ) : null}
      </div>

      <BottomBar
        view="today"
        start={{ label: "Start Workout", onStart }}
        onNavigate={onNavigate ?? (() => {})}
      />
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="section">
      <div className="section-title">{title}</div>
      {children}
    </div>
  );
}

type OnSwap = ((name: string) => void) | undefined;

function BlockDetail({ blocks, sessionRpe, onSwap }: {
  blocks: Plan["blocks"]; sessionRpe: number | null; onSwap: OnSwap;
}) {
  if (!blocks) return null;
  return (
    <>
      <TypeDetail blocks={blocks} sessionRpe={sessionRpe} onSwap={onSwap} />
      {/* PROGRAM-2: the extra rides on every block type, so it renders outside
          the switch rather than being repeated in each branch. */}
      <SuggestedExtra k={blocks.suggested_extra} />
    </>
  );
}

function TypeDetail({ blocks, sessionRpe, onSwap }: {
  blocks: NonNullable<Plan["blocks"]>; sessionRpe: number | null; onSwap: OnSwap;
}) {
  switch (blocks.type) {
    // A rest day never reaches Setup — App renders RestDayScreen for it.
    case "rest":      return null;
    case "circuit":   return <CircuitDetail b={blocks} sessionRpe={sessionRpe} onSwap={onSwap} />;
    case "intervals": return <IntervalsDetail b={blocks} />;
    case "steady":    return <SteadyDetail b={blocks} />;
    case "mobility":  return <MobilityDetail b={blocks} />;
    case "walk":      return <WalkDetail b={blocks} />;
    // A Recovery Flow never reaches Setup — App renders FlowScreen for it.
    case "recovery_flow": return null;
    default:          return assertNeverBlock(blocks);
  }
}

function exerciseLine(ex: PlannedExercise): string {
  const target =
    ex.format === "reps"
      ? `${ex.rep_low != null ? `${ex.rep_low}–` : ""}${ex.target_reps ?? "?"} reps`
      : holdWords(ex, " sec");
  const load =
    ex.target_load_lbs != null && ex.format === "reps"
      ? ` @ ~${ex.target_load_lbs} lb`
      : "";
  return `${target}${load}`;
}

function ExerciseList({ exercises, rounds, sessionRpe, onSwap }: {
  exercises: PlannedExercise[]; rounds: number; sessionRpe: number | null; onSwap?: OnSwap;
}) {
  const targets = useContext(Targets);
  return (
    <ul className="list">
      {exercises.map((ex, i) => {
        const t = targets.get(ex.name);
        const tags = exerciseTags(ex, sessionRpe);
        const sets = exerciseSets(ex, rounds);
        return (
          <li key={`${ex.name}-${i}`} className={ex.added_by ? "exercise--added" : undefined}>
            <strong>{ex.name}</strong>
            {" — "}
            {sets !== rounds ? `${sets} set${sets === 1 ? "" : "s"} × ` : ""}
            {exerciseLine(ex)}
            {t && <span className="setup-target" data-testid="setup-target"> · {targetWords(t)}</span>}
            {tags.length > 0 && <span className="exercise-tags"> · {tags.join(" · ")}</span>}
            {ex.min_rest_sec != null && setupReminder(ex.notes) && (
              <span className="dim"> · {setupReminder(ex.notes)}</span>
            )}
            {onSwap && ex.alt && (
              <button type="button" className="btn setup-swap" onClick={() => onSwap(ex.name)}
                      aria-label={`Use ${ex.alt.name} instead of ${ex.name}`}>
                Use {ex.alt.name}
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function CircuitDetail({ b, sessionRpe, onSwap }: {
  b: CircuitBlocks; sessionRpe: number | null; onSwap: OnSwap;
}) {
  const exercises = Array.isArray(b.exercises) ? b.exercises : [];
  const rounds = b.rounds ?? 1;
  const segments = segmentsInUse(b);
  return (
    <>
      {b.warmup ? (
        <Section title="Warmup">
          <div className="list">{b.warmup}</div>
        </Section>
      ) : b.prep_unknown ? (
        // LOCATION-1: this gym has no configured warmup. Say so — the row used
        // to carry the office's "5 min elliptical, easy" wherever it happened,
        // which named equipment that is not in the room.
        <Section title="Warmup">
          <div className="list muted" data-testid="warmup-unknown">
            Not configured for this location — warm up as you see fit and log it.
          </div>
        </Section>
      ) : null}
      {exercises.length > 0 && segments ? (
        // FULLBODY-1: one list per segment, each with its own rounds.
        segments.map((seg, k) => {
          const segRounds = segmentRounds(seg);
          const list = exercises.filter((ex) => ex.segment === k);
          if (list.length === 0) return null;
          return (
            <Section key={k} title={`${seg.title} — ${segRounds} round${segRounds === 1 ? "" : "s"}`}>
              <ExerciseList exercises={list} rounds={segRounds} sessionRpe={sessionRpe} onSwap={onSwap} />
            </Section>
          );
        })
      ) : exercises.length > 0 ? (
        <Section title={`Exercises — ${rounds} round${rounds === 1 ? "" : "s"}`}>
          <ExerciseList exercises={exercises} rounds={rounds} sessionRpe={sessionRpe} />
        </Section>
      ) : (
        <div className="list muted">No exercises in this block.</div>
      )}
      {b.cooldown ? (
        <Section title="Cooldown">
          <div className="list">{b.cooldown}</div>
        </Section>
      ) : b.prep_unknown ? (
        <Section title="Cooldown">
          <div className="list muted" data-testid="cooldown-unknown">
            Not configured for this location.
          </div>
        </Section>
      ) : null}
      <FinisherDetail f={b.finisher} />
    </>
  );
}

function IntervalsDetail({ b }: { b: IntervalsBlocks }) {
  const t = b.intervals_template;
  const rounds = b.rounds ?? 1;
  return (
    <>
      {b.warmup_sec != null && b.warmup_sec > 0 && (
        <Section title={`Warmup — ${Math.round(b.warmup_sec / 60)} min`}>
          <div className="list">{b.warmup_settings ?? ""}</div>
        </Section>
      )}
      <Section title={`Intervals — ${b.intervals ? b.intervals.reps : rounds} rounds`}>
        {b.intervals ? (
          <ul className="list" data-testid="intervals-program2">
            <li>{b.intervals.reps}× {b.intervals.work_sec}s hard / {b.intervals.easy_sec}s easy</li>
            <ZoneLine z={b.zones} label="Work" pick="work" />
            <ZoneLine z={b.zones} label="Easy" pick="easy" />
          </ul>
        ) : t ? (
          <ul className="list">
            <li>Work {t.work_sec}s — {t.work_settings ?? ""}</li>
            <li>Rest {t.rest_sec}s — {t.rest_settings ?? ""}</li>
          </ul>
        ) : (
          <div className="list muted">No interval template configured.</div>
        )}
      </Section>
      {b.cooldown_sec != null && b.cooldown_sec > 0 && (
        <Section title={`Cooldown — ${Math.round(b.cooldown_sec / 60)} min`}>{null}</Section>
      )}
      <FinisherDetail f={b.finisher} />
    </>
  );
}

/** One zone target as a list row. Renders nothing at all when the row carries
 * no usable numbers -- the card must not invent a range. */
function ZoneLine({
  z,
  label = "Target HR",
  pick = "work",
}: {
  z: SessionZones | null | undefined;
  label?: string;
  pick?: "work" | "easy";
}) {
  const text = pick === "work" ? workZoneText(z) : easyZoneText(z);
  if (!text) return null;
  const src = (pick === "work" ? z?.work?.source : z?.easy?.source) ?? null;
  return (
    <li data-testid={`zone-${pick}`}>
      {label}: {text}
      {src && <span className="dim"> · {src}</span>}
    </li>
  );
}

/** PROGRAM-2: an extra offered alongside the session. Display only -- it seeds
 * no row and logs nothing, so it is deliberately not a button. */
function SuggestedExtra({ k }: { k: string | null | undefined }) {
  const label = extraLabel(k);
  if (!label) return null;
  return (
    <Section title="Suggested extra">
      <div className="list dim" data-testid="suggested-extra">+ {label} — optional</div>
    </Section>
  );
}

function SteadyDetail({ b }: { b: SteadyBlocks }) {
  const rangeText =
    Array.isArray(b.target_range_min)
      ? `${b.target_range_min[0]}–${b.target_range_min[1]} min`
      : typeof b.target_range_min === "string"
      ? b.target_range_min
      : null;
  return (
    <>
      {b.warmup_sec != null && b.warmup_sec > 0 && (
        <Section title={`Warmup — ${Math.round(b.warmup_sec / 60)} min`}>
          {b.warmup_settings && <div className="list">{b.warmup_settings}</div>}
        </Section>
      )}
      <Section title={`Steady · ${b.duration_min} min`}>
        <ul className="list">
          {b.intensity && <li>Intensity: {b.intensity}</li>}
          {rangeText && <li>Target: {rangeText}</li>}
          <ZoneLine z={b.zones} />
          {b.ran_as === "z2_variant" && b.z2_variant_reason && (
            <li className="dim" data-testid="z2-variant-reason">{b.z2_variant_reason}</li>
          )}
        </ul>
      </Section>
      {b.cooldown_sec != null && b.cooldown_sec > 0 && (
        <Section title={`Cooldown — ${Math.round(b.cooldown_sec / 60)} min`}>
          {b.cooldown_settings && <div className="list">{b.cooldown_settings}</div>}
        </Section>
      )}
      <FinisherDetail f={b.finisher} />
    </>
  );
}

function MobilityDetail({ b }: { b: MobilityBlocks }) {
  return (
    <>
      <Section title={`Mobility${b.duration_min ? ` · ${b.duration_min} min` : ""}`}>
        {b.notes && <div className="list">{b.notes}</div>}
      </Section>
      <FinisherDetail f={b.finisher} />
    </>
  );
}

function WalkDetail({ b }: { b: WalkBlocks }) {
  return (
    <>
      <div className="list">
        {b.duration_min} min · {b.intensity ?? "easy"}
      </div>
      <FinisherDetail f={b.finisher} />
    </>
  );
}

function FinisherDetail({ f }: { f: Finisher | null | undefined }) {
  if (!f) return null;
  const exercises = Array.isArray(f.exercises) ? f.exercises : [];
  if (exercises.length === 0) return null;
  const title = f.display_name ?? "Finisher";
  return (
    <Section title={`${title}${f.rounds && f.rounds > 1 ? ` — ${f.rounds} rounds` : ""}`}>
      <ul className="list">
        {exercises.map((ex, i) => (
          <li key={`${ex.name}-${i}`}>
            <strong>{ex.name}</strong>
            {" — "}
            {exerciseLine(ex)}
          </li>
        ))}
      </ul>
    </Section>
  );
}
