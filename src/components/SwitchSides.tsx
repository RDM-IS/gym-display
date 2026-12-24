import Figure from "./Figure";

/** BOTH-SIDES: over the stage while he changes sides, like yoga's. */
export default function SwitchSides({ name, left }: { name: string; left: number }) {
  return (
    <div className="stage-over switch-sides" data-testid="switch-sides" role="status">
      <div className="flow-switch-title">Switch sides</div>
      <Figure name={name} mirrored />
      <div className="flow-switch-next">{name}</div>
      <div className="flow-move">Starts in <span className="mono">{Math.ceil(left)}</span></div>
    </div>
  );
}
