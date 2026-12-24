import type { Plan } from "./types";

/** FULLBODY-ABC: swap one lift for its listed alternative (Smith squat for DB
 * goblet squat). The original becomes the alternative, so the same button
 * swaps it back. Weights are looked up per lift, so nothing carries over. */
export function swapAlt(plan: Plan, name: string): Plan {
  const b = plan.blocks;
  if (b?.type !== "circuit" || !Array.isArray(b.exercises)) return plan;
  return {
    ...plan,
    blocks: {
      ...b,
      exercises: b.exercises.map((ex) => (ex.name === name && ex.alt && ex.equipment_class
        ? { ...ex, name: ex.alt.name, equipment_class: ex.alt.equipment_class, target_load_lbs: null,
            // "Set the safety stops" belongs to the Smith machine; keep the reps.
            notes: ex.alt_notes ?? ex.notes?.split(";")[0] ?? null, alt_notes: ex.notes ?? null,
            alt: { name: ex.name, equipment_class: ex.equipment_class } }
        : ex)),
    },
  };
}
