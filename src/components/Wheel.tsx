import { useEffect, useState } from "react";
import { spot, type MenuGo, type MenuNode } from "../lib/menu";

/** WHEEL: one choice in the middle, its options around it. The middle goes back. */
export default function Wheel({ root, onGo }: { root: MenuNode; onGo: (go: MenuGo) => void }) {
  // Labels, not nodes: a room change rebuilds the tree, and a path that no
  // longer exists falls back to as far as it still goes.
  const [path, setPath] = useState<string[]>([]);
  const trail: MenuNode[] = [root];
  for (const label of path) {
    const next = trail[trail.length - 1].children?.find((c) => c.label === label && c.children);
    if (!next) break;
    trail.push(next);
  }
  const depth = trail.length - 1;
  useEffect(() => { if (path.length !== depth) setPath((p) => p.slice(0, depth)); }, [path.length, depth]);

  const at = trail[depth];
  const kids = at.children ?? [];
  const parent = depth > 0 ? trail[depth - 1] : null;
  return (
    <div className="wheel" role="group" aria-label={at.label} data-testid="wheel" key={trail.map((t) => t.label).join("/")}>
      {kids.map((c, i) => {
        const p = spot(i, kids.length);
        const mid = spot(i, kids.length, 0.195);
        return (
          <div key={c.label}>
            <span className="wheel-arrow" aria-hidden="true"
                  style={{ left: `${mid.x * 100}%`, top: `${mid.y * 100}%`,
                           transform: `translate(-50%, -50%) rotate(${mid.deg}deg)` }} />
            <button type="button" className={`wheel-node${c.next ? " wheel-node--next" : ""}`}
                    style={{ left: `${p.x * 100}%`, top: `${p.y * 100}%` }}
                    onClick={() => (c.go ? onGo(c.go) : setPath([...path.slice(0, depth), c.label]))}>
              <span className="wheel-label">{c.label}</span>
              {c.sub && <span className="wheel-sub">{c.sub}</span>}
            </button>
          </div>
        );
      })}
      {parent ? (
        <button type="button" className="wheel-node wheel-hub" aria-label={`Back to ${parent.label}`}
                data-testid="wheel-back" onClick={() => setPath(path.slice(0, depth - 1))}>
          <span className="wheel-label">{at.label}</span>
          <span className="wheel-sub">back</span>
        </button>
      ) : (
        <div className="wheel-node wheel-hub"><span className="wheel-label">{at.label}</span></div>
      )}
    </div>
  );
}
