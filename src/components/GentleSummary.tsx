import { useCallback, useEffect, useRef, useState } from "react";
import NotesField from "./NotesField";
import { gentleSummary, movesNeeded, type Moves } from "../lib/gentle";
import { submitLog } from "../lib/log-queue";
import type { Plan } from "../lib/types";

/** What was last recorded, so coming back to this screen doesn't write it again. */
let lastSent = "";

/** The end of a mobility or core session. It is recorded on arrival; there is
 * nothing to score. A note is optional and is the only thing the button sends. */
export default function GentleSummary({ plan, moves, elapsed_sec, onLogged, onEnd }: {
  plan: Plan; moves: Moves; elapsed_sec: number; onLogged: () => void; onEnd: () => void;
}) {
  const [note, setNote] = useState("");
  const [status, setStatus] = useState<"idle" | "saving" | "error">("idle");
  const unsaved = useRef(false);
  const need = movesNeeded(moves.total);

  const send = useCallback(async (text: string) => {
    const r = await submitLog(gentleSummary(plan, moves, elapsed_sec, text));
    unsaved.current = r.status === "error";
    if (r.status !== "error") onLogged();
    return !unsaved.current;
  }, [plan, moves, elapsed_sec, onLogged]);

  useEffect(() => {
    const key = `${plan.plan_date}:${plan.plan_id}:${plan.session_type}:${moves.done}`;
    if (moves.done === 0 || key === lastSent) return;
    lastSent = key;
    void send("").then((ok) => { if (!ok) { lastSent = ""; setStatus("error"); } });
  }, [plan, moves.done, send]);

  async function end() {
    if (moves.done === 0 || (!note.trim() && !unsaved.current)) { onEnd(); return; }
    setStatus("saving");
    if (await send(note)) onEnd();
    else setStatus("error");
  }

  return (
    <div className="log-card log-summary" data-testid="gentle-summary">
      <p className="desc">
        {moves.done === 0 ? "Nothing done, so nothing will be saved."
          : moves.done >= need ? "Counts as done."
          : `Saved, but it takes ${need} moves to count as done.`}
      </p>
      {moves.done > 0 && <NotesField value={note} onChange={setNote} disabled={status === "saving"} />}
      {status === "error" && <div className="log-error">Couldn't save. End workout tries again.</div>}
      <button type="button" className="log-save log-finish" onClick={() => void end()} disabled={status === "saving"}>
        {status === "saving" ? "Saving…" : "End workout"}
      </button>
    </div>
  );
}
