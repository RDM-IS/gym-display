import { useEffect, useMemo, useState } from "react";
import { fetchLibrary, fetchRecommend, fetchStrengthNext, fetchWeekProgram, postMakeup, type FetchStatusResult,
         type Recommendation } from "../lib/api";
import { ADHOC_PLAN_ID } from "../lib/adhoc";
import { FULL_BODY_TYPES, STRENGTH_TYPES, strengthLabel } from "../lib/format";
import Wheel from "../components/Wheel";
import { buildMenu, type MenuGo } from "../lib/menu";
import WeekPlanCard from "../components/WeekPlanCard";
import { liftRoomToday, moveLift, type PlanStart, type WeekProgram } from "../lib/week-program";
import { counterView, countsTypes } from "../lib/strengthCounter";
import type { LibraryLocation, LibraryResponse, LibrarySession, Plan } from "../lib/types";

// ---------------------------------------------------------------------------
// SESSION-LIB — start any session on demand.
//
// * Buttons are session TYPES; the location decides which appear. What a
//   location can't support is ABSENT, not greyed — the library the box builds
//   only lists what each place can hold.
// * The location defaults to where the cycle says Ryan is today, shown as a
//   chip. Tapping it picks another for THIS launch only; nothing is saved.
// * Every session is the seeder's own row for today's program week.
// ---------------------------------------------------------------------------

interface Props {
  onLaunch: (plan: Plan, sessionType: string) => void;
  /** MAKEUP-2: today's rest row is now the made-up session — go run it. */
  onMadeUp?: () => void;
  /** PAIN-1: today is a check-in day off. SESSION-OPEN 5a: it warns, it does
   * not hide — every session stays launchable under a banner. Read live from
   * today's row: the library may have been built before the check-in. */
  dayOff?: boolean;
  /** SESSION-OPEN 5a: App's one /status read (null while loading). The week
   * counter and the "counts" tags both come from its `strength_quota`. */
  status?: FetchStatusResult | null;
  /** ROW-CIRCUIT: open the rower circuit. Absent = not offered. */
  onOpenRowCircuit?: () => void;
  /** ROW-LADDER: open the rower-only ladder. */
  onOpenRowLadder?: () => void;
  /** QUICK-START: open a ride or run ladder. */
  onOpenLadder?: (kind: "ride" | "run") => void;
  /** WEEK-PROGRAM: open the sprint or steady screen, from the plan or bare. */
  onOpenCardio?: (start: Extract<PlanStart, { type: "sprints" | "steady" }> | "sprints" | "steady") => void;
}

/** QUICK-START buttons for these library session types; the Extras list below
 * leaves out strength, which only the Strength button opens. */
/** On a Start button, so not repeated under More. */
const ON_A_BUTTON = new Set(["recovery_flow", "yoga_strength"]);

function dayName(iso: string): string {
  const d = new Date(`${iso}T12:00:00`);
  return d.toLocaleDateString(undefined, { weekday: "short", month: "numeric", day: "numeric" });
}

type Load =
  | { state: "loading" }
  | { state: "error"; message: string }
  | { state: "ok"; data: LibraryResponse };

/** A launchable Plan: the library entry with the ad-hoc placeholder id. */
export function planFromLibrary(s: LibrarySession, today: string): Plan {
  return {
    plan_id: ADHOC_PLAN_ID,
    plan_date: today,
    phase: s.phase,
    week_num: s.week_num,
    session_type: s.session_type as Plan["session_type"],
    target_rpe: (s.target_rpe ?? 0) as number,
    est_duration_min: (s.est_duration_min ?? 0) as number,
    is_skipped: false,
    blocks: s.blocks,
  };
}

export default function LibraryScreen({ onLaunch, onMadeUp, dayOff = false, status = null, onOpenRowCircuit,
                                       onOpenRowLadder, onOpenLadder, onOpenCardio }: Props) {
  const counter = counterView(status);
  const counts = countsTypes(status);
  const [nextStrength, setNextStrength] = useState<string | null>(null);
  const [strengthErr, setStrengthErr] = useState<string | null>(null);
  const [rec, setRec] = useState<Recommendation | null>(null);
  useEffect(() => {
    let live = true;
    void fetchRecommend().then((r) => { if (live) setRec(r); });
    return () => { live = false; };
  }, []);
  useEffect(() => {
    let live = true;
    void fetchStrengthNext().then((r) => {
      if (!live) return;
      if (r.status === "ok") setNextStrength(r.session_type);
      else setStrengthErr(r.message);
    });
    return () => { live = false; };
  }, []);
  const [week, setWeek] = useState<WeekProgram | null>(null);
  useEffect(() => {
    let live = true;
    void fetchWeekProgram().then((w) => { if (live) setWeek(w); });
    return () => { live = false; };
  }, []);
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [makeup, setMakeup] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  const [locKey, setLocKey] = useState<string | null>(null);   // null = today's
  const [picking, setPicking] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetchLibrary().then((r) => {
      if (cancelled) return;
      setLoad(r.status === "ok" ? { state: "ok", data: r.data } : { state: "error", message: r.message });
    });
    return () => { cancelled = true; };
  }, []);

  const lib = load.state === "ok" && load.data.available ? load.data : null;
  // Today's room: where today's lift is, else where the cycle says he is.
  const liftRoom = liftRoomToday(week);
  const todayKey = lib?.locations.some((l) => l.key === liftRoom) ? liftRoom : lib?.today_location_key ?? null;
  const location: LibraryLocation | null = useMemo(() => {
    if (!lib) return null;
    const key = locKey ?? todayKey;
    return lib.locations.find((l) => l.key === key) ?? null;
  }, [lib, locKey, todayKey]);

  if (load.state === "loading") {
    return <div className="screen screen--center"><div className="h2 dim">Loading sessions…</div></div>;
  }
  if (load.state === "error") {
    return (
      <div className="screen screen--center">
        <div className="h1">Sessions</div>
        <div className="desc">Couldn't load the session library: {load.message}</div>
      </div>
    );
  }
  if (!load.data.available) {
    return (
      <div className="screen screen--center">
        <div className="h1">Sessions</div>
        <div className="desc">{load.data.reason}</div>
      </div>
    );
  }
  const data = load.data;
  const isToday = (locKey ?? todayKey) === todayKey;
  // RECOMMEND is worked out for the cycle's room, so it only speaks for that one.
  const recHere = isToday && todayKey === data.today_location_key;

  // WEEK-PROGRAM: the plan names the room, and a room he picks by hand moves
  // today's lift (moveLift). Each Start opens that room's own version.
  const planned = (s: Extract<PlanStart, { type: "session" }>) =>
    data.locations.find((l) => l.key === s.location_key)?.sessions.find((x) => x.session_type === s.session_type);
  const canStart = (s: PlanStart) =>
    s.type === "session" ? !!planned(s) : s.type === "ladder"
      ? !!(s.ladder === "ladder" ? onOpenRowLadder : onOpenLadder) : !!onOpenCardio;
  const startPlan = (s: PlanStart) => {
    if (s.type === "session") {
      const found = planned(s);
      if (found) onLaunch(planFromLibrary(found, data.today), found.session_type);
    } else if (s.type === "ladder") {
      if (s.ladder === "ladder") onOpenRowLadder?.(); else onOpenLadder?.(s.ladder);
    } else onOpenCardio?.(s);
  };
  const go = (g: MenuGo) => {
    if (g.type !== "open") return startPlan(g);
    if (g.screen === "row_circuit") onOpenRowCircuit?.();
    else if (g.screen === "ladder") onOpenRowLadder?.();
    else if (g.screen === "sprints") onOpenCardio?.("sprints");
    else onOpenLadder?.(g.screen);
  };

  return (
    <div className="screen screen--scroll library">
      <div className="h1">Start a session</div>
      <div className={`strength-counter strength-counter--${counter.tone}`} data-testid="strength-counter"
           data-tone={counter.tone} role="status">
        {counter.text}
      </div>
      {data.makeup?.offer && !dayOff && (
        <div className="log-card library-makeup">
          <div className="log-card-name">Make up {data.makeup.offer.display_name}</div>
          <p className="desc">
            Not done on {dayName(data.makeup.offer.missed_date)}. Doing it today makes
            that day a rest day and today this session.
          </p>
          {makeup.error && <div className="log-error">{makeup.error}</div>}
          <button
            type="button"
            className="btn btn--block"
            disabled={makeup.busy}
            onClick={async () => {
              const o = data.makeup!.offer!;
              setMakeup({ busy: true, error: null });
              const r = await postMakeup(o.missed_plan_id, o.rest_plan_id);
              if (r.status === "ok") { setMakeup({ busy: false, error: null }); onMadeUp?.(); }
              else setMakeup({ busy: false, error: r.message });
            }}
          >
            {makeup.busy ? "Swapping…" : `Make it up today`}
          </button>
        </div>
      )}
      {!data.makeup?.offer && data.makeup?.offer_blocked && (
        <p className="desc">{data.makeup.offer_blocked}, so it can't be made up here today.</p>
      )}
      {data.makeup?.repeat && (
        <p className="desc">
          {data.makeup.not_done.length} sessions not done this week
          ({data.makeup.not_done.map((m) => `${dayName(m.plan_date)} ${m.display_name}`).join(", ")}).
          The week repeats — Artemis will ask you to confirm.
        </p>
      )}
      {dayOff && (
        <p className="desc library-dayoff" data-testid="day-off-banner">
          Day off from the check-in — gentle mobility suggested.
        </p>
      )}
      <div className="library-loc">
        <button
          type="button"
          className="chip flag-chip chip--on"
          aria-label="Change location for this session"
          onClick={() => setPicking((p) => !p)}
        >
          {location ? location.display : "Unknown location"}
          {isToday ? " · today" : " · this session only"} ▾
        </button>
      </div>
      {picking && (
        <div className="chip-row chip-row--flags library-loc-pick" role="group" aria-label="Locations">
          {data.locations.map((l) => (
            <button
              key={l.key}
              type="button"
              className={`chip flag-chip${l.key === location?.key ? " chip--on" : ""}`}
              onClick={() => { setLocKey(l.key === todayKey ? null : l.key); setPicking(false); }}
            >
              {l.display}
            </button>
          ))}
        </div>
      )}
      {data.stale && (
        <p className="desc dim">
          Built for {data.generated_on} — send "rebuild sessions" to Artemis.
        </p>
      )}
      {/* WHEEL: the plan beside the picker. Everything below is the same set of
          sessions as a list, one tap away. */}
      <div className="library-top">
        <WeekPlanCard week={locKey ? moveLift(week, location, nextStrength) : week} canStart={canStart} onStart={startPlan} />
        {location && <Wheel root={buildMenu(location, nextStrength)} onGo={go} />}
      </div>
      <details className="library-all">
        <summary className="btn" data-testid="library-list">All sessions as a list</summary>
      {location && (
        <QuickStart
          // RECOMMEND: only for TODAY'S room -- a highlight on a room he has
          // picked for this launch only would be a recommendation for a day
          // that isn't happening.
          rec={recHere && rec?.available ? rec : null}
          location={location} today={data.today} nextStrength={nextStrength} strengthErr={strengthErr}
          onLaunch={onLaunch} onOpenRowCircuit={onOpenRowCircuit} onOpenRowLadder={onOpenRowLadder}
          onOpenLadder={onOpenLadder} onOpenCardio={onOpenCardio} counts={counts}
        />
      )}
      <h3 className="section-title library-extras-title">More</h3>
      {!location ? (
        <p className="desc">Today's location isn't in the library.</p>
      ) : location.sessions.length === 0 ? (
        <p className="desc">No extras can be run at {location.display} yet.</p>
      ) : (
        <div className="library-list">
          {location.sessions.filter((s) => !STRENGTH_TYPES.has(s.session_type)
                                  && !ON_A_BUTTON.has(s.session_type)).map((s) => (
            <button
              key={s.session_type}
              type="button"
              data-recommended={recHere && rec?.available && rec.more?.includes(s.session_type) ? "true" : undefined}
              className={`btn btn--block library-item${recHere && rec?.available && rec.more?.includes(s.session_type) ? " quick-btn--rec" : ""}`}
              onClick={() => onLaunch(planFromLibrary(s, data.today), s.session_type)}
            >
              <span className="library-name">{s.display_name}</span>
              <CountsTag type={s.session_type} counts={counts} />
              {s.est_duration_min ? <span className="library-min mono">{s.est_duration_min} min</span> : null}
            </button>
          ))}
        </div>
      )}
      <p className="desc dim library-foot">
        Extras are low-impact work on top of the plan — they count toward your
        history, never against it.
      </p>
      </details>
    </div>
  );
}

// ---------------------------------------------------------------------------
// QUICK-START (Ryan, 2026-10-20): "avoid overly complicated automation. Give me
// buttons to decide what I want to do and when."
//
//   Cardio:   Row (+ floor) · Ride · Run   — the same ladder: strokes, watts, pace or heart rate
//   Strength: next in the A → B → C rotation, built for the room picked above
//   Yoga — Intense · Recovery
//
// A button whose session the room can't hold is absent, not greyed — the
// library's own rule. The cardio buttons are always offered: he is the one
// standing next to the machine.
// ---------------------------------------------------------------------------

/** SESSION-OPEN 5a: a button whose session type is in the Lambda's
 * STRENGTH_DAY_TYPES is tagged — doing it moves the week counter. */
function CountsTag({ type, counts }: { type: string; counts: ReadonlySet<string> }) {
  return counts.has(type) ? <span className="counts-tag" data-testid="counts-tag">counts</span> : null;
}

function QuickStart({ rec, location, today, nextStrength, strengthErr, onLaunch, onOpenRowCircuit,
                      onOpenRowLadder, onOpenLadder, onOpenCardio, counts }: {
  rec: Recommendation | null;
  location: LibraryLocation; today: string; nextStrength: string | null; strengthErr: string | null;
  onLaunch: Props["onLaunch"]; onOpenRowCircuit?: () => void; onOpenRowLadder?: () => void;
  onOpenLadder?: (kind: "ride" | "run") => void;
  onOpenCardio?: Props["onOpenCardio"];
  counts: ReadonlySet<string>;
}) {
  const find = (t: string) => location.sessions.find((s) => s.session_type === t) ?? null;
  const strength = nextStrength ? find(nextStrength) : null;
  // SESSION-OPEN 3a: Bodyweight is its own button, shown wherever the library
  // lists it for this room — it is never "next" in the rotation, so it does not
  // ride on nextStrength. Same Setup / Workout / Done screens as Full Body; every
  // exercise is a no-load class, so there are no load fields.
  const bodyweight = find("strength_bw");
  // FULLBODY-ABC: all three are always there, the next one marked. A library
  // built before them lists none, and the single "next" button stands in.
  const fullBody = FULL_BODY_TYPES.map(find).filter((s): s is LibrarySession => s !== null);
  const circuitA = fullBody.length > 0 ? find("strength_full") : null;
  const hasAnyStrength = location.sessions.some((s) => STRENGTH_TYPES.has(s.session_type));
  const yoga = find("yoga_strength");
  const recovery = find("recovery_flow");
  const launch = (s: LibrarySession) => onLaunch(planFromLibrary(s, today), s.session_type);
  const on = (b: NonNullable<Recommendation["primary"]>) => rec?.primary === b;
  const cls = (b: NonNullable<Recommendation["primary"]>) => `btn quick-btn${on(b) ? " quick-btn--rec" : ""}`;
  const tag = (b: NonNullable<Recommendation["primary"]>) =>
    on(b) ? <span className="quick-rec-tag" data-testid="quick-rec-tag">Recommended</span> : null;
  return (
    <section className="quick-start" data-testid="quick-start" aria-label="Start a workout">
      <h2 className="section-title">Start</h2>
      {rec?.reason && (
        <p className="desc dim quick-rec-reason" data-testid="quick-rec-reason">Recommended: {rec.label} — {rec.reason}</p>
      )}
      <div className="quick-row" role="group" aria-label="Cardio">
        {onOpenRowLadder && (
          <button type="button" className={cls("row")} data-testid="quick-row" onClick={onOpenRowLadder}>
            <span className="quick-name">Row</span>{tag("row")}<span className="quick-sub">ladder · stroke rate</span>
          </button>
        )}
        {onOpenRowCircuit && (
          <button type="button" className={cls("row_circuit")} data-testid="quick-row-circuit" onClick={onOpenRowCircuit}>
            <span className="quick-name">Row + floor</span>{tag("row_circuit")}
            <CountsTag type="row_circuit" counts={counts} /><span className="quick-sub">circuit</span>
          </button>
        )}
        {onOpenLadder && (
          <>
            <button type="button" className={cls("ride")} data-testid="quick-ride" onClick={() => onOpenLadder("ride")}>
              <span className="quick-name">Ride</span>{tag("ride")}<span className="quick-sub">ladder · watts</span>
            </button>
            <button type="button" className={cls("run")} data-testid="quick-run" onClick={() => onOpenLadder("run")}>
              <span className="quick-name">Run</span>{tag("run")}<span className="quick-sub">ladder · min per mile</span>
            </button>
          </>
        )}
      </div>
      {onOpenCardio && (
        <div className="quick-row" role="group" aria-label="More cardio">
          <button type="button" className="btn quick-btn" data-testid="quick-sprints" onClick={() => onOpenCardio("sprints")}>
            <span className="quick-name">Sprints</span><span className="quick-sub">row · you set both paces</span>
          </button>
          <button type="button" className="btn quick-btn" data-testid="quick-steady" onClick={() => onOpenCardio("steady")}>
            <span className="quick-name">Steady</span><span className="quick-sub">one easy pace</span>
          </button>
        </div>
      )}
      <div className="quick-row" role="group" aria-label="Strength">
        {fullBody.map((s) => {
          const next = s.session_type === nextStrength;
          return (
            <button key={s.session_type} type="button" className={next ? cls("strength") : "btn quick-btn"}
                    data-testid={`quick-${s.session_type}`} onClick={() => launch(s)}>
              <span className="quick-name">{strengthLabel(s.session_type)}</span>{next && tag("strength")}
              <CountsTag type={s.session_type} counts={counts} />
              <span className="quick-sub">{next ? "next · " : ""}{s.est_duration_min} min</span>
            </button>
          );
        })}
        {circuitA && (
          <button type="button" className="btn quick-btn" data-testid="quick-strength_full"
                  onClick={() => launch(circuitA)}>
            <span className="quick-name">{strengthLabel("strength_full")}</span>
            <CountsTag type="strength_full" counts={counts} />
            <span className="quick-sub">{circuitA.est_duration_min} min · heart rate up</span>
          </button>
        )}
        {fullBody.length > 0 ? null : strength ? (
          <button type="button" className={cls("strength")} data-testid="quick-strength" onClick={() => launch(strength)}>
            <span className="quick-name">{strengthLabel(strength.session_type)}</span>{tag("strength")}
            <CountsTag type={strength.session_type} counts={counts} />
            <span className="quick-sub">next · {location.display}</span>
          </button>
        ) : hasAnyStrength && strengthErr ? (
          <p className="desc dim" data-testid="quick-strength-error">
            Strength: couldn't tell which session is next ({strengthErr}).
          </p>
        ) : null}
        {bodyweight && (
          <button type="button" className={cls("bodyweight")} data-testid="quick-bodyweight"
                  onClick={() => launch(bodyweight)}>
            <span className="quick-name">Bodyweight</span>{tag("bodyweight")}
            <CountsTag type={bodyweight.session_type} counts={counts} />
            <span className="quick-sub">
              {bodyweight.est_duration_min ? `${bodyweight.est_duration_min} min` : "full body"} · no equipment
            </span>
          </button>
        )}
      </div>
      <div className="quick-row" role="group" aria-label="Yoga and recovery">
        {yoga && (
          <button type="button" className={cls("yoga")} data-testid="quick-yoga" onClick={() => launch(yoga)}>
            <span className="quick-name">Yoga — Intense</span>{tag("yoga")}
            <CountsTag type={yoga.session_type} counts={counts} />
            <span className="quick-sub">{yoga.est_duration_min ? `${yoga.est_duration_min} min` : "strength & balance"}</span>
          </button>
        )}
        {recovery && (
          <button type="button" className={cls("recovery")} data-testid="quick-recovery" onClick={() => launch(recovery)}>
            <span className="quick-name">Recovery</span>{tag("recovery")}
            <CountsTag type={recovery.session_type} counts={counts} />
            <span className="quick-sub">{recovery.est_duration_min ? `${recovery.est_duration_min} min` : "flow"}</span>
          </button>
        )}
      </div>
    </section>
  );
}
