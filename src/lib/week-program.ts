// WEEK-PROGRAM (2026-12-23): this week's sessions, as artemis serves them
// (knowledge/week_program.py). This file only types and words them; which
// session, which room and which letter are decided there.

export type PlanStart =
  | { type: "session"; session_type: string; location_key: string }
  | ({ type: "sprints" } & SprintPlan)
  | { type: "ladder"; ladder: "ladder" | "ride" | "run" }
  | { type: "steady"; minutes: number; machine: SteadyMachine | null };

export interface SprintPlan {
  rounds: number;
  hard_sec: number;
  easy_sec: number;
  hard_rate: number;
  easy_rate: number;
}

/** "treadmill" is the incline walk; "run" is a run, on the same machine. */
export type SteadyMachine = "row" | "bike" | "treadmill" | "run";

export interface PlanItem {
  kind: string;
  slot: string;
  title: string;
  detail: string;
  room: string | null;
  start: PlanStart | null;
  done: boolean;
}

export interface PlanDayItems {
  date: string;
  is_today: boolean;
  items: PlanItem[];
}

export type WeekProgram =
  | { available: false; reason: string }
  | { available: true; starts_on: string; started: boolean; light: boolean; days: PlanDayItems[] };

export function longDay(iso: string): string {
  return new Date(`${iso}T12:00:00`).toLocaleDateString("en-US",
    { weekday: "long", month: "long", day: "numeric" });
}

export function shortDay(iso: string): string {
  return new Date(`${iso}T12:00:00`).toLocaleDateString("en-US", { weekday: "short" });
}
