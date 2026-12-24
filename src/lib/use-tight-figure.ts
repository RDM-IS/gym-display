import { useLayoutEffect, type RefObject } from "react";
import { VIEW_H, VIEW_W } from "../assets/poses/figure";

/** Figures are drawn on one 400 × 300 page with a lot of sky. On the stage that
 * made a cat-cow the size of a thumbnail, so the view closes in on the drawing.
 * Capped, so a lying figure's lines don't get much thicker than a standing one's. */
export const MAX_ZOOM = 1.6;

export function useTightFigure(ref: RefObject<HTMLElement | null>, name: string): void {
  useLayoutEffect(() => {
    const svg = ref.current?.querySelector("svg");
    if (!svg || typeof svg.getBBox !== "function") return;
    const b = svg.getBBox();
    if (!b.width || !b.height) return;
    const pad = 14;
    const w = Math.max(b.width + 2 * pad, VIEW_W / MAX_ZOOM);
    const h = Math.max(b.height + 2 * pad, VIEW_H / MAX_ZOOM);
    svg.setAttribute("viewBox", `${b.x + b.width / 2 - w / 2} ${b.y + b.height + pad - h} ${w} ${h}`);
  }, [ref, name]);
}
