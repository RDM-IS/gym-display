/** EFFORT (Ryan, 2026-12-23): one tap after a set. Stored as RPE 10 to 6. */
const LEFT = [0, 1, 2, 3, 4] as const;

export default function EffortChips({ value, onChange, disabled }: {
  value: number | null; onChange: (v: number | null) => void; disabled?: boolean;
}) {
  return (
    <div className="rpe" role="group" aria-label="How many more could you do?" data-no-swipe>
      <div className="chip-label">How many more could you do?</div>
      <div className="chip-row chip-row--effort">
        {LEFT.map((n) => {
          const rpe = 10 - n;
          // An older half-step reads as the nearer whole one.
          const on = value != null && (n === 4 ? value <= 6 : Math.round(value) === rpe);
          return (
            <button key={n} type="button" className={`chip rpe-chip${on ? " chip--on" : ""}`} aria-pressed={on}
                    aria-label={n === 4 ? "4 or more left" : `${n} left`} disabled={disabled}
                    onClick={() => onChange(on ? null : rpe)}>
              {n === 4 ? "4+" : n}
            </button>
          );
        })}
      </div>
    </div>
  );
}
