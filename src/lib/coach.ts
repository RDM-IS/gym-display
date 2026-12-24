import type { Target, Why } from "./target";
import type { SetEntry } from "./log-state";

// COACH (Ryan, 2026-12-23): "a hard core trainer, a workout buddy willing to
// push you to your potential, not let you scrape by." In it with him: "we".
// Never insulting, never about body or weight. FIXED lines picked by rule and
// date, so nothing here is generated and the same day always says the same.

const LINES: Partial<Record<Why, string[]>> = {
  first: ["First time on this one. Find a weight we can own.", "New lift. Start honest, then build."],
  up: ["We earned the next weight. Take it.", "Every set was there last time. Heavier today."],
  coasted: ["We left reps in there last time. Not today.", "Last time was too easy. Pay it back now."],
  rep: ["One more rep than last time. That's the job.", "Beat last time by one."],
  hold: ["Own this weight.", "Same weight, cleaner reps."],
  no_effort: ["Same weight, and tell me how many were left.", "Call the effort this time so we can move up."],
  back: ["Been a while. Start here and build it back.", "First one back. Smooth, then heavier next time."],
  stuck: ["Three sessions stuck. We drop, rebuild, and go past it.", "Step back once so we can go through it."],
  light: ["Lighter week. Staying easy is the win.", "Leave it easy today. That's an order."],
  pain: ["This one hurt. No pushing it today.", "Easy on this one. Stop if it bites."],
  eased: ["Lighter on this one today, on purpose.", "Eased for today. Keep it clean."],
  climb: ["Next weight is a big jump. More reps first.", "Same weight, more reps. We're earning the jump."],
  set_climb: ["Too easy, and the next weight is a big jump. More reps.", "Same weight. Give me more reps."],
  set_up: ["Too easy. Go heavier.", "We had more in there. Next weight up."],
  set_same: ["Same again. Don't give a rep back.", "Hold that number."],
  set_down: ["Drop one weight and get the reps.", "Lighter, and every rep good."],
  reps_only: ["One more than last time.", "Beat your last number."],
};

/** Same day, same lift, same line; another day, another one. */
function pick(lines: readonly string[], seed: string): string {
  let h = 0;
  for (const c of seed) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return lines[h % lines.length];
}

export function lastSetLine(cap: number | null): string {
  return cap != null && cap <= 8 ? "Last set. Every good rep until 2 are left."
    : "Last set. Every good rep until 1 is left.";
}

/** One line for the screen. */
export function coachLine(t: Target, seed: string): string {
  if (t.lastSet && !["pain", "eased", "light", "set_down"].includes(t.why)) return lastSetLine(t.cap);
  // Never "one more" over a card that asks for the same reps.
  const held = (t.why === "reps_only" || t.why === "set_climb") && t.from?.reps != null && t.reps != null && t.reps <= t.from.reps;
  return pick((held ? LINES.set_same : LINES[t.why]) ?? LINES.hold!, seed);
}

const n = (x: number) => (Number.isInteger(x) ? String(x) : x.toFixed(1));
/** A Smith bar is counted as 0, so nobody is told to lift "0". */
const lb = (x: number) => (x === 0 ? "the empty bar" : n(x));

/** "Goblet squat next. Last time, 45 for 12, 3 left. Today, 50 for 8. ..." The
 * coaching goes first when the rest is too short, then last time. */
export function spokenTarget(name: string, t: Target, seed: string, fits: (s: string) => boolean): string | null {
  const head = `${name} next.`;
  const f = t.from;
  const did = f && f.reps != null
    ? `${f.today ? "Last set" : "Last time"}, ${f.weight != null ? `${lb(f.weight)} for ` : ""}${f.reps}${
      f.rpe != null ? `, ${f.rpe >= 10 ? "nothing" : n(10 - f.rpe)} left` : ""}.` : "";
  const now = t.weight != null ? `${f?.today ? "Now" : "Today"}, ${lb(t.weight)} for ${t.reps}.`
    : t.reps != null ? `${t.reps} reps.` : "";
  const order = coachLine(t, seed);
  for (const parts of [[head, did, now, order], [head, now, order], [head, now]]) {
    const s = parts.filter(Boolean).join(" ");
    if (fits(s)) return s;
  }
  return null;
}

/** What to say about the set just logged. Null = nothing worth saying. */
export function afterSet(set: SetEntry, o: { record: boolean; push: boolean; seed: string;
  /** What this lift's next set asks for; null after the last one. The words
   * must never ask for something the next card doesn't. */
  next: Target | null }):
  { text: string; loud: boolean } | null {
  if (o.record) return { text: pick(["New best! That's ours now.", "Best we've ever done on this!"], o.seed), loud: true };
  if (!o.push || set.rpe_actual == null) return null;
  if (set.rpe_actual <= 7) {
    const lines = o.next?.why === "set_up" ? ["Three or more left? Go heavier.", "That was a warm-up. Load it."]
      : o.next && (o.next.reps ?? 0) > (set.reps_done ?? 0) ? ["Three or more left? Then give me more reps.", "Too easy. More reps next set."]
      : o.next ? ["Three or more left. Same again, every rep good.", "Easy one. Hold that number."]
      : ["Three or more left on the last set? Next time we take them.", "We left some in there. Next time, all of it."];
    return { text: pick(lines, o.seed), loud: true };
  }
  if (set.rpe_actual >= 10) return { text: "Nothing left is too far. Keep one or two in there.", loud: false };
  return null;
}

/** One thing to beat, for the cardio start screens. */
export const CARDIO_ORDER = {
  sprints: "Today's order: the last round matches the first. No fade.",
  ladder: "Today's order: hold every step. Medium effort, not a race.",
  steady: "Today's order: stay easy the whole way. Easy is the win.",
} as const;
