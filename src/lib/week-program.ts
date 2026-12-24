// WEEK-PROGRAM (2026-12-23): this week's sessions, as artemis serves them
// (knowledge/week_program.py). This file only types and words them; which
// session, which room and which letter are decided there.

import { strengthLabel } from "./format";
import type { LibraryLocation } from "./types";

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

/** The room of today's lift, while it is still to do. On a Wisconsin Friday he
 * wakes at home and lifts at Richfield, so the picker opens where the weights
 * are. Null = nothing to say, use the day's own room. */
export function liftRoomToday(w: WeekProgram | null): string | null {
  if (!w?.available) return null;
  const lift = w.days.find((d) => d.is_today)?.items.find((i) => i.kind === "lift" && !i.done);
  return lift?.start?.type === "session" ? lift.start.location_key : null;
}

/** "I'll set it if it's wrong" (Ryan, 2026-12-23): a room he picks by hand moves
 * today's unfinished lift there. The next Full Body if that room can hold it,
 * else the bodyweight circuit; a room with neither leaves the plan alone. */
export function moveLift(w: WeekProgram | null, room: LibraryLocation | null, next: string | null): WeekProgram | null {
  if (!w?.available || !room) return w;
  const has = (t: string | null) => !!t && room.sessions.some((s) => s.session_type === t);
  const type = has(next) ? next! : has("strength_bw") ? "strength_bw" : null;
  if (!type) return w;
  const move = (i: PlanItem): PlanItem => i.kind !== "lift" || i.done ? i : {
    ...i, title: type === "strength_bw" ? "Bodyweight circuit" : strengthLabel(type), room: room.display,
    detail: "Where you said you are", start: { type: "session", session_type: type, location_key: room.key } };
  return { ...w, days: w.days.map((d) => (d.is_today ? { ...d, items: d.items.map(move) } : d)) };
}

export function longDay(iso: string): string {
  return new Date(`${iso}T12:00:00`).toLocaleDateString("en-US",
    { weekday: "long", month: "long", day: "numeric" });
}

export function shortDay(iso: string): string {
  return new Date(`${iso}T12:00:00`).toLocaleDateString("en-US", { weekday: "short" });
}
