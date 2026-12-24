import { useRef } from "react";
import PoseFigure, { hasPoseArt } from "../assets/poses";
import MoveFigure from "../assets/circuit/MoveFigure";
import { MOVES } from "../assets/circuit/moves";
import { useTightFigure } from "../lib/use-tight-figure";

/** Cardio and warm-up machines, by the body moving on them. A bike has no
 * drawing yet, so it shows none rather than a wrong one. */
const SAME_AS: Record<string, string> = {
  "easy row": "rowing machine", "rower": "rowing machine", "incline walk": "march in place", "easy run": "jog in place",
  "treadmill": "march in place", "reclined hamstring stretch": "wind release",
};

/** The stage's figure: the moving one when the exercise has two positions,
 * else the still pose, else nothing. Exact names only. moveFor()'s loose
 * matching is for the TRX circuit, and would draw a strap row for a dumbbell
 * row. */
export default function Figure({ name, mirrored = false }: {
  name: string;
  /** The other side of a one-sided move. */
  mirrored?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useTightFigure(ref, name);
  const key = name.trim().toLowerCase();
  const art = SAME_AS[key] ?? key;
  const moves = !!MOVES[art];
  if (!moves && !hasPoseArt(art)) return null;
  return (
    <div className={`stage-figure${mirrored ? " stage-figure--mirrored" : ""}`} data-testid="stage-figure" ref={ref} key={name}>
      {moves ? <MoveFigure name={art} /> : <PoseFigure name={art} />}
    </div>
  );
}
