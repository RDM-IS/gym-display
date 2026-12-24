import type { OverviewResponse } from "./types";

// STATUS-RINGS (Ryan, 2026-12-23): "7 days, use a pie chart for Morning,
// Afternoon, Evening - empty for no work done, full when done. or like Apple's
// Rings" and "Maybe Exercise, Weight, Nutrition?". Both: three rings for the
// week, and a day ring in three parts for each of the last seven days.

export const PARTS = ["morning", "afternoon", "evening"] as const;
export type Part = (typeof PARTS)[number];
export interface PartWork { name: string; done: boolean }
export interface DayParts { date: string; parts: Record<Part, PartWork[]> }
export type DayPartsResponse = { available: true; days: DayParts[] } | { available: false; reason: string };

/** Full = something was finished; half = started and left; empty = nothing. */
export type Fill = "full" | "half" | "empty";
export function fillOf(work: PartWork[]): Fill {
  return work.some((w) => w.done) ? "full" : work.length ? "half" : "empty";
}

export interface WeekRing {
  key: "exercise" | "weight" | "nutrition";
  label: string;
  /** Days out of 7, or null when it could not be read. Never a 0 standing in
   * for a failed read. */
  days: number | null;
  /** What a day counts for. */
  what: string;
}

/** Three rings, one unit: days out of the last seven. */
export function weekRings(parts: DayPartsResponse | null, goals: OverviewResponse["goals"] | null | undefined): WeekRing[] {
  const active = parts?.available
    ? parts.days.filter((d) => PARTS.some((p) => fillOf(d.parts[p]) === "full")).length : null;
  const ok = <T extends { section: { ok: boolean } }>(g: T | null | undefined, f: (g: T) => number | null | undefined) =>
    g?.section.ok ? f(g) ?? null : null;
  return [
    { key: "exercise", label: "Exercise", days: active, what: "trained" },
    { key: "weight", label: "Weight", days: ok(goals?.weight, (g) => g.days_7d), what: "weighed in" },
    { key: "nutrition", label: "Nutrition", days: ok(goals?.nutrition, (g) => g.days_logged), what: "logged food" },
  ];
}

/** An arc of a circle at 0,0 as an SVG path, clockwise from 12 o'clock. */
export function arc(r: number, from: number, to: number): string {
  const at = (t: number) => {
    const a = (t - 0.25) * 2 * Math.PI;
    return `${(r * Math.cos(a)).toFixed(3)} ${(r * Math.sin(a)).toFixed(3)}`;
  };
  return `M ${at(from)} A ${r} ${r} 0 ${to - from > 0.5 ? 1 : 0} 1 ${at(to)}`;
}
