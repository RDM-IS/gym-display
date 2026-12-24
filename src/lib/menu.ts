import type { LibraryLocation } from "./types";
import type { PlanStart } from "./week-program";
import { FULL_BODY_TYPES, strengthLabel } from "./format";

// ---------------------------------------------------------------------------
// WHEEL (Ryan's sketch, 2026-12-23): Choose -> Cardio -> Row -> Sprint. One
// thing in the middle, its choices around it; the middle goes back.
//
// Pure: the tree for a room. A session the room can't hold is absent, the
// library's own rule. Cardio is always offered: he is the one standing next to
// the machine. A choice with one option inside it starts that option.
// ---------------------------------------------------------------------------

export type CardioOpen = "sprints" | "ladder" | "ride" | "run" | "row_circuit";

export type MenuGo =
  | PlanStart
  | { type: "open"; screen: CardioOpen };

export interface MenuNode {
  label: string;
  /** A second line under the label ("next", "43 min"). */
  sub?: string;
  /** Exactly one of the two. */
  children?: MenuNode[];
  go?: MenuGo;
  next?: boolean;
}

const open = (screen: CardioOpen): MenuGo => ({ type: "open", screen });
const steady = (machine: "row" | "bike" | "treadmill" | "run"): MenuGo =>
  ({ type: "steady", minutes: 40, machine });

export function buildMenu(location: LibraryLocation, nextStrength: string | null): MenuNode {
  const has = (t: string) => location.sessions.find((s) => s.session_type === t);
  const session = (label: string, t: string, showMin = true): MenuNode[] => {
    const s = has(t);
    return s ? [{ label, sub: showMin && s.est_duration_min ? `${s.est_duration_min} min` : undefined,
                  go: { type: "session", session_type: t, location_key: location.key } }] : [];
  };
  const strength: MenuNode[] = [
    ...FULL_BODY_TYPES.flatMap((t) => session(strengthLabel(t), t)
      .map((n) => (t === nextStrength ? { ...n, sub: "next", next: true } : n))),
    ...session("Circuit", "strength_full"),
    ...session("Bodyweight", "strength_bw"),
  ];
  const groups: MenuNode[] = [
    { label: "Cardio", children: [
      { label: "Bike", children: [{ label: "Ladder", go: open("ride") }, { label: "Steady", go: steady("bike") }] },
      { label: "Row", children: [
        { label: "Sprint", go: open("sprints") }, { label: "Ladder", go: open("ladder") },
        { label: "Floor", sub: "row + floor", go: open("row_circuit") }, { label: "Steady", go: steady("row") }] },
      { label: "Run", children: [{ label: "Ladder", go: open("run") }, { label: "Steady", go: steady("run") }] },
      { label: "Treadmill", sub: "incline walk", go: steady("treadmill") },
    ] },
    { label: "Strength", children: strength },
    { label: "Mobility", children: [...session("Mobility", "mobility"), ...session("Mobility + core", "mobility_core")] },
    { label: "Yoga", children: [...session("Intense", "yoga_strength"), ...session("Recovery", "recovery_flow"),
                                ...session("Post-drive", "post_drive_yoga")] },
    { label: "Core", children: session("Core", "core") },
  ];
  return { label: "Choose", children: groups.flatMap(collapse) };
}

/** Nothing inside: gone. One thing inside: that thing, under the group's name. */
function collapse(n: MenuNode): MenuNode[] {
  if (!n.children) return [n];
  if (n.children.length === 0) return [];
  if (n.children.length === 1) return [{ ...n.children[0], label: n.label }];
  return [n];
}

/** Where choice `i` of `n` sits, clockwise from the top, as fractions of the
 * wheel's width and height. */
export function spot(i: number, n: number, radius = 0.36): { x: number; y: number; deg: number } {
  const deg = (360 / n) * i;
  const rad = ((deg - 90) * Math.PI) / 180;
  return { x: 0.5 + radius * Math.cos(rad), y: 0.5 + radius * Math.sin(rad), deg };
}
