import SessionList, { type ListRow } from "./SessionList";
import type { Cursor, Section, Step } from "../lib/steps";
import { formatMMSS } from "../lib/timer";
import type { ExerciseCompletion } from "../lib/log-state";

interface Props {
  steps: Step[];
  sections: Section[];
  cursor: Cursor;
  /** Per-exercise completion derived in WorkoutScreen via buildCompletionMap.
   * Full ✓ renders only when logged >= total; partial logged shows a
   * subtle "n/m ✓" badge. */
  completion?: Map<string, ExerciseCompletion>;
  /** Portrait: render as a one-line strip until expanded. */
  collapsed?: boolean;
  /** When set, the map shows a collapse / expand toggle. */
  onToggleCollapsed?: () => void;
  /** GD-DEFER: exercises moved "later" this round (tagged until they come up). */
  deferred?: readonly string[];
}

/** Journey map listing every step of the session once. Steps inside a
 * circuit show (currentRound/total). Current step gets ›; past dims.
 * Keeps the current step in view. */
export default function JourneyMap({
  steps,
  sections,
  cursor,
  deferred = [],
  completion,
  collapsed,
  onToggleCollapsed,
}: Props) {
  const currentStep = steps[cursor.stepIndex] ?? null;
  const sectionByStart = new Map<number, Section>();
  for (const s of sections) sectionByStart.set(s.startIndex, s);

  const rows: ListRow[] = steps.map((step, i) => {
    const section = sectionByStart.get(i);
    const isAhead = i > cursor.stepIndex;
    const inCurrentCircuit = !!step.circuitId && step.circuitId === currentStep?.circuitId;
    // Completion is global per exercise name.
    const exName = step.kind === "exercise" ? step.exerciseRef?.name ?? null : null;
    const comp = exName ? completion?.get(exName) ?? null : null;
    return {
      label: step.label,
      dur: formatMMSS(step.duration_sec),
      kind: step.kind,
      className: step.isRoundBreak ? "jmap-row--round-break" : undefined,
      section: section ? { title: section.title, kind: section.kind } : null,
      meta: step.circuitId && step.totalRounds && step.totalRounds > 1
        ? `(${inCurrentCircuit ? cursor.currentRound : "–"}/${step.totalRounds})` : null,
      extra: (
        <>
          {isAhead && exName && deferred.includes(exName) && (
            <span className="jmap-later" data-testid="jmap-later">later</span>
          )}
          {comp && comp.logged >= comp.total && (
            <span className="jmap-check" aria-label="fully logged">✓</span>
          )}
          {comp && comp.logged > 0 && comp.logged < comp.total && (
            <span className="jmap-partial mono" aria-label={`${comp.logged} of ${comp.total} sets logged`}>
              {comp.logged}/{comp.total} ✓
            </span>
          )}
        </>
      ),
    };
  });
  return <SessionList rows={rows} index={cursor.stepIndex} collapsed={collapsed} onToggleCollapsed={onToggleCollapsed} />;
}
