import type { EquipmentClass } from "./equipment";

export type { EquipmentClass };

export type SessionType =
  // ENUM-EXPAND: these mirror health.plan.session_type. `rest` arrived with
  // migration 042 (EVENING-1) and was missing here, so nothing in this app
  // knew rest days existed — see RestBlocks below.
  | "rest"
  | "strength_a"
  | "strength_b"
  | "strength_c"
  | "cardio_intervals"
  | "cardio_z2"
  | "walk"
  | "rest_mobility"
  | "recovery_flow"
  // YOGA-6 (2026-09-28): artemis emits this from EXTRA_TYPES. ENUM-EXPAND — the
  // UNION is the fix, not the switches: a value missing here compiles cleanly and
  // only shows up at runtime, and adding it is what forces every Record and
  // never-default below to account for it.
  | "yoga_strength"
  // ENUM-EXPAND again (2026-09-28): artemis has emitted `core` and `mobility`
  // from `_extra()` all along -- session_library offers both as launchable
  // extras -- and neither was declared here. Nothing crashed, because
  // SESSION_LABELS falls back to `?? plan.session_type`, so a launched Core
  // extra simply displayed as the raw string "core". That is the quiet version
  // of the rest-day crash: the union is the fix, and adding these two is what
  // forced SESSION_LABELS to name them.
  | "core"
  | "mobility"
  // WEEK-PROGRAM (2026-12-23): ad hoc extras, never plan rows.
  | "post_drive_yoga"
  | "mobility_core"
  // BW-CIRCUIT (2026-09-29). Swappable onto any day, so it reaches health.plan
  // and migration 049 widens that CHECK. The UNION goes first, as always: adding
  // it here is what breaks the build at SESSION_LABELS until the value is named.
  | "bodyweight_circuit"
  // WEEK-TEMPLATE / FULLBODY-1 (2026-11-01): migration 058 widens the CHECK.
  // A strength day built as a segmented circuit (blocks.segments).
  | "strength_full"
  // FULLBODY-ABC (2026-12-23): real-rest full body, on demand only. A segmented
  // circuit with `min_rest`; three pairs, each its own segment.
  | "strength_fb_a"
  | "strength_fb_b"
  | "strength_fb_c"
  // SESSION-OPEN 3a (2026-11-09): the bodyweight full-body session, same
  // segmented-circuit shape, no load fields (every class is no-load). Migration
  // 059 widens the CHECK; the UNION goes first, as always.
  | "strength_bw";

export type ExerciseFormat = "reps" | "duration";

/** Planned (target) exercise — appears in main blocks and in finishers. */
export interface PlannedExercise {
  name: string;
  format: ExerciseFormat;
  target_reps?: number | null;
  target_load_lbs?: number | null;
  duration_sec?: number | null;
  /** BOTH-SIDES: the hold for ONE side. duration_sec is side, swap, side. */
  side_sec?: number | null;
  rest_after_sec?: number | null;
  notes?: string | null;
  /** Optional explicit class; otherwise inferred from the name (equipment.ts). */
  equipment_class?: EquipmentClass | null;
  // ── Check-in adjustment (Artemis FRIDAY-1) ──
  /** Sets for THIS exercise when it differs from the circuit's rounds. */
  sets?: number | null;
  /** FULLBODY-1: 0-based index into CircuitBlocks.segments. */
  segment?: number | null;
  /** FULLBODY-ABC: the shortest rest after this lift, in a `min_rest` session. */
  min_rest_sec?: number | null;
  /** Bottom of the rep range; target_reps is the top. */
  rep_low?: number | null;
  /** RPE for the lift's last set: as many good reps as he has. */
  last_set_rpe?: number | null;
  /** The same movement on other equipment, offered on Setup. */
  alt?: { name: string; equipment_class: EquipmentClass } | null;
  /** The note of the lift it was swapped from (lib/swap-alt.ts). */
  alt_notes?: string | null;
  /** Per-exercise RPE ceiling. */
  rpe_cap?: number | null;
  /** Use this percent of the usual load (80 = −20%). Legacy (FRIDAY-1). */
  load_pct?: number | null;
  /** PAIN-1: the last logged load a lighter target_load_lbs was taken from. */
  load_from?: number | null;
  /** PAIN-1: "go lighter than last time" when there was no load to lighten. */
  load_note?: string | null;
  /** "checkin" when a substitution put it here. */
  added_by?: string | null;
  /** The exercise it replaced. */
  replaces?: string | null;
}

/** blocks.adjustment — written by Artemis when a morning check-in changed the plan. */
export interface PlanAdjustment {
  reason?: string | null;
  rules_fired?: string[] | null;
  checkin_id?: string | null;
  at?: string | null;
  removed?: string[] | null;
  added?: string[] | null;
  eased?: string[] | null;
  summary?: string[] | null;
}

/** Legacy name kept as alias for the circuit-exercise tests. */
export type CircuitExercise = PlannedExercise;

/** Finisher block — can attach to any main block. */
export interface Finisher {
  type?: string | null;
  rounds?: number | null;
  exercises?: PlannedExercise[] | null;
  rest_after_sec?: number | null;
  display_name?: string | null;
}

/** Fields shared by every blocks variant. */
interface BlocksBase {
  display_name?: string | null;
  equipment?: string[] | null;
  setup_notes?: string[] | null;
  /** Present when today's plan was adjusted by a check-in. */
  adjustment?: PlanAdjustment | null;
  /** The plan as written (blocks + row fields) before the adjustment. */
  original?: unknown;
  /** Session-wide RPE ceiling after a recovery adjustment. */
  rpe_cap?: number | null;
  /** Mobility added by an adjustment. */
  mobility_focus?: string[] | null;
  mobility_min?: number | null;
  finisher?: Finisher | null;
  /** LOCATION-1: what a load means where this session happens. Absent on rows
   * seeded before LOCATION-1, which are all office rows. */
  load_config?: LoadConfigByClass | null;
  /** PROGRAM-2: the heart-rate target(s) this session is run at. `source` says
   * where the numbers came from, because they are an estimate until ZONE-1. */
  zones?: SessionZones | null;
  /** PROGRAM-2: an extra offered ALONGSIDE this session -- a session_type key
   * like `core`. Display only: it seeds no row, and tapping it opens that
   * library entry. */
  suggested_extra?: string | null;
  /** LOCATION-1: which gym — `office`, `richfield`, … */
  location_key?: string | null;
  /** The human location words ("the office"). `location_key` is the stable id. */
  location?: string | null;
  /** LOCATION-1 (2026-09-26): this location has NO configured warmup or
   * cooldown, so the row deliberately carries neither. Absent `warmup` alone is
   * ambiguous — a session may simply not have one — so the flag makes it a
   * positive fact and the screen says so instead of showing nothing. Same
   * discipline as an absent `load_config`. */
  prep_unknown?: boolean | null;
}

/** One class's loading rules, exactly as the plan row carries them. */
export type LoadSpec =
  | { mode: "none" }
  | {
      mode: "numeric";
      step: number;
      min: number;
      max: number;
      /** Plate-loaded: the bar's own weight, and the plates available per side. */
      bar?: number;
      plates?: number[];
      note?: string;
    };

export type LoadConfigByClass = Partial<Record<EquipmentClass, LoadSpec>>;

/** PROGRAM-2: one zone target as the row carries it. */
export interface ZoneTarget {
  zone: string;
  low_bpm: number;
  high_bpm: number;
  /** "estimate, Tanaka HRmax 174, age 49; ZONE-1 replaces" */
  source: string;
}

/** `work` is the target; `easy` is what "easy" means between intervals. Both
 * travel on the row so the screen never derives one from the other. */
export interface SessionZones {
  work?: ZoneTarget | null;
  easy?: ZoneTarget | null;
}

export interface IntervalsTemplate {
  work_sec: number;
  work_settings?: string | null;
  rest_sec: number;
  rest_settings?: string | null;
}

/** FULLBODY-1 (2026-11-01): one part of a segmented circuit. Each segment runs
 * its own rounds with its own round-break rest, in order. */
export interface CircuitSegment {
  title: string;
  rounds: number;
  rest_between_rounds_sec: number;
}

export interface PrepStage {
  name: string;
  duration_sec: number;
  /** BOTH-SIDES: the hold for one side, when it has two. */
  side_sec?: number | null;
  note?: string;
}

export interface CircuitBlocks extends BlocksBase {
  type: "circuit";
  /** PREP-STAGES: the warm-up / cool-down as separate things to do, each with
   * its own time. The text line stays as the one-line summary. */
  warmup_stages?: PrepStage[] | null;
  cooldown_stages?: PrepStage[] | null;
  warmup?: string | null;
  /** With `segments`, this is the largest segment's rounds, kept for older
   * consumers — ignore it when segments are present. */
  rounds?: number | null;
  /** FULLBODY-1: when non-empty, the body is one circuit per segment, built
   * from the exercises whose `segment` is that index. */
  segments?: CircuitSegment[] | null;
  rest_between_rounds_sec?: number | null;
  /** FULLBODY-ABC: rests are minimums. Nothing starts by itself, and the next
   * set is held back until the minimum has passed. */
  min_rest?: boolean | null;
  /** A lighter week: two rounds, no heavier weights, no all-out last set. */
  light?: boolean | null;
  /** Total rest since the last real set when the paired lift was skipped. */
  unpaired_rest_sec?: number | null;
  /** May be absent — earlier seed plans always carried this, but the
   * runtime payload is JSONB and not enforced. Treat as optional. */
  exercises?: PlannedExercise[] | null;
  cooldown?: string | null;
}

export interface IntervalsBlocks extends BlocksBase, CardioCommon {
  type: "intervals";
  warmup_sec?: number | null;
  warmup_settings?: string | null;
  /** The finisher shape. PROGRAM-2's own interval sessions carry `intervals`
   * below instead, so this is optional rather than required. */
  intervals_template?: IntervalsTemplate | null;
  /** PROGRAM-2: reps x work / easy, with the warm-up and cool-down either side. */
  intervals?: { reps: number; work_sec: number; easy_sec: number } | null;
  warmup_min?: number | null;
  cooldown_min?: number | null;
  rounds?: number | null;
  cooldown_sec?: number | null;
  cooldown_settings?: string | null;
}

/** Cardio steady block (e.g. "Long Z2 Bike"). NO top-level exercises array. */
/** The fields a cardio session carries whatever shape it runs in. Both steady
 * and intervals rows get these from the same builder, so they are declared once
 * -- a strength block has no business advertising `ran_as`. */
interface CardioCommon {
  /** CARDIO-LOC: resolved by artemis from the location's inventory. */
  cardio?: CardioResolved | null;
  /** True when the location has no cardio at all (MSP home). */
  no_equipment?: boolean;
  /** PROGRAM-2: "intervals" or "z2_variant". A row seeded as intervals that
   * runs as Z2 says WHY in `z2_variant_reason`, because "why is this Zone 2
   * today" is the first thing he will ask. */
  ran_as?: "intervals" | "z2_variant" | null;
  z2_variant_reason?: string | null;
  /** ROW-SCHEDULE (artemis, 2026-10-19): the planned MSP-morning row says which
   * screen it is. Absent on a rower day planned before the schedule = ladder. */
  row_kind?: "ladder" | "circuit" | null;
  intensity?: string | null;
}

export interface SteadyBlocks extends BlocksBase, CardioCommon {
  type: "steady";
  warmup_sec?: number | null;
  warmup_settings?: string | null;
  cooldown_sec?: number | null;
  cooldown_settings?: string | null;
  duration_min: number;
  target_range_min?: [number, number] | string | null;
}

/** Mobility / rest day block. */
export interface MobilityBlocks extends BlocksBase {
  type: "mobility";
  notes?: string | null;
  duration_min?: number | null;
}

/** One timed hold in a Recovery Flow (YOGA-1). */
export interface FlowStep {
  /** Table position, "1".."20". */
  step: string;
  name: string;
  side: "R" | "L" | null;
  /** "Right leg forward", "Lean left"… */
  side_label?: string | null;
  duration_sec: number;
  /** YOGA-4: seconds to move INTO this pose from the one before. The seeded
   * table is the only source of transition lengths. */
  transition_sec: number;
  /** Rounds this pose is played in. Absent = every round; easy pose is [1]. */
  rounds?: number[] | null;
  /** R and L entries of one group must hold equally long. */
  mirror_group: string | null;
  cue?: string | null;
  /** Easier option, e.g. "Dolphin — forearms down". */
  easier?: string | null;
  /** Body position. Descriptive since YOGA-4; nothing computes from it. */
  posture?: string | null;
  /** How the voice says it, when it differs ("Downward facing dog"). */
  spoken?: string | null;
  /** YOGA-5: display spelling, shown small beneath the English name. */
  sanskrit?: string | null;
  /** YOGA-5: phonetic respelling, for speechSynthesis ONLY — the engine
   * mispronounces the proper spelling. Never rendered. */
  sanskrit_spoken?: string | null;
  /** YOGA-5: one short line spoken partway into the hold, then silence.
   * Present on every pose, null when a pose deliberately has none. */
  cue_mid?: string | null;
}

export interface FlowHold {
  name: string;
  side?: null;
  /** Savasana has one; meditation and the Stretch Trainer do not. */
  sanskrit?: string | null;
  sanskrit_spoken?: string | null;
  /** Null for meditation and savasana: those two are silent for the whole of
   * their timer. */
  cue_mid?: string | null;
  duration_sec: number;
  /** Seconds to move into it (YOGA-4). */
  transition_sec: number;
  cue?: string | null;
  posture?: string | null;
}

/** Guided, hands-free mobility flow (YOGA-1). */
export interface RecoveryFlowBlocks extends BlocksBase {
  type: "recovery_flow";
  location?: string | null;
  rounds: number;
  /** Every hold, every round (YOGA-4). Nothing doubles any more. */
  hold_sec?: number | null;
  /** YOGA-5: seconds into a hold at which its one mid-hold line is spoken. */
  cue_mid_sec?: number | null;
  /** Legacy (YOGA-1): the old 5 s preview. Ignored since YOGA-3. */
  preview_sec?: number | null;
  /** Seconds before a hold ends that the next pose is announced. */
  leadin_sec?: number | null;
  /** Posture when Start is tapped (standing at the iPad). */
  start_posture?: string | null;
  /** Timed blocks before round 1 (seated meditation; office: Stretch Trainer). */
  pre?: FlowHold[] | null;
  flow: FlowStep[];
  close?: FlowHold | null;
  total_sec?: number | null;
  notes?: string | null;
}

/** Legacy walk block — pre-dates the `steady`/`mobility` split. */
export interface WalkBlocks extends BlocksBase {
  type: "walk";
  duration_min: number;
  intensity?: string | null;
}

/** A rest day: no exercises, nothing to log. `blocks.type === "rest"` has been
 * arriving from the API since migration 042; until 2026-09-25 this union did
 * not include it, so every switch below fell through to assertNeverBlock and
 * the screen threw on every rest day. */
export interface RestBlocks extends BlocksBase {
  type: "rest";
  notes?: string | null;
}

export type Blocks =
  | RestBlocks
  | CircuitBlocks
  | IntervalsBlocks
  | SteadyBlocks
  | MobilityBlocks
  | WalkBlocks
  | RecoveryFlowBlocks;

/** Compile-time exhaustiveness helper — any new Blocks variant that isn't
 * handled in a switch will hit this and fail to type-check. */
export function assertNeverBlock(b: never): never {
  throw new Error(`Unhandled blocks.type: ${(b as { type?: string }).type}`);
}

export interface Plan {
  plan_id: number;
  plan_date: string;
  phase: number;
  week_num: number;
  session_type: SessionType;
  target_rpe: number;
  est_duration_min: number;
  is_skipped: boolean;
  blocks: Blocks;
}

export interface NoPlanResponse {
  error: "no_plan";
  fallback: string;
}

export type IntervalKind =
  | "warmup"
  | "work"
  | "rest"
  | "round_break"
  | "cooldown";

export interface Interval {
  kind: IntervalKind;
  name: string;
  duration_sec: number;
  description?: string;
  reps?: number;
  load_lbs?: number;
  round?: number;
  total_rounds?: number;
}

// ---------------------------------------------------------------------------
// /api/health/status payload
// ---------------------------------------------------------------------------

export interface DayStripEntry {
  plan_date: string;
  session_type: SessionType | null;
  is_skipped: boolean;
  is_logged: boolean;
  is_today: boolean;
  phase: number | null;
  week_num: number | null;
}

export interface ExerciseLog {
  log_type: "strength_set" | "cardio_block";
  exercise: string | null;
  set_num: number | null;
  reps_done: number | null;
  weight_lbs: number | null;
  duration_sec: number | null;
  distance_m: number | null;
  hr_avg: number | null;
  hr_peak: number | null;
  rpe_actual: number | null;
  notes: string | null;
}

export interface LoggedSession {
  plan_id: number;
  plan_date: string;
  session_type: SessionType;
  phase: number;
  week_num: number;
  rpe_actual: number | null;
  logged_at: string;
  notes: string | null;
  exercises: ExerciseLog[];
}

export interface Banner {
  phase: number;
  week_num: number;
  phase_name: string | null;
  as_of_date: string;
}

export interface TodaySummary {
  plan_id: number | null;
  session_type: SessionType | null;
  is_skipped: boolean;
  is_logged: boolean;
  exists: boolean;
}

export interface TrendPoint {
  date: string;
  value: number;
}

export interface StatusResponse {
  today: string;
  window_start: string;
  window_end: string;
  today_summary: TodaySummary;
  banner: Banner | null;
  day_strip: DayStripEntry[];
  most_recent_session: LoggedSession | null;
  same_type_history: LoggedSession[];
  rpe_trend: TrendPoint[];
  weight_trend: TrendPoint[];
  /** SESSION-OPEN. Optional: an older Lambda doesn't send it. */
  strength_quota?: StrengthQuota | null;
}

/** SESSION-OPEN: strength days this Sun..Sat week toward 3 (one read on the
 *  Lambda; `section.ok === false` means unreadable — never read it as zero). */
export type StrengthQuotaStatus = "met" | "on_track" | "tight" | "short" | "not_counted";

export interface StrengthQuota {
  section: { ok: boolean; reason: string | null };
  week_start: string | null;
  week_end: string | null;
  strength_days: string[];
  count: number | null;
  required: number | null;
  needed: number | null;
  days_left: number | null;
  status: StrengthQuotaStatus | null;
  /** SESSION-OPEN 5a: STRENGTH_DAY_TYPES as the Lambda serves it — the buttons
   *  tagged "counts". Optional: an older Lambda doesn't send it. */
  strength_day_types?: string[];
}

// ---------------------------------------------------------------------------
// POST /api/health/log — write path
// ---------------------------------------------------------------------------

export type LogType = "strength_set" | "cardio_block" | "session_summary";

export interface LogSetIn {
  set_num?: number | null;
  reps_done?: number | null;
  weight_lbs?: number | null;
  rpe_actual?: number | null;
  duration_sec?: number | null;
  distance_m?: number | null;
  hr_avg?: number | null;
  hr_peak?: number | null;
  is_skipped?: boolean;
  notes?: string | null;
  /** ROW-CIRCUIT (artemis migration 055): strokes/min held in a rowing block. */
  stroke_rate?: number | null;
  /** ROW-CIRCUIT: this block's own window, ISO 8601. `logged_at` is insert
   * time and cannot bound an exercise saved minutes later on a record card. */
  started_at?: string | null;
  ended_at?: string | null;
  /** ROW-DNF (artemis migration 056): what the round was prescribed, and
   * whether he finished it at that target. Progression reads these. */
  target_spm?: number | null;
  target_sec?: number | null;
  dnf?: boolean | null;
  /** QUICK-START (artemis 057): a ride or run ladder round's heart-rate target. */
  target_bpm?: number | null;
  /** LADDER-UNITS (artemis 060): held and target. Pace is seconds per mile. */
  watts?: number | null;
  target_watts?: number | null;
  pace_sec_mi?: number | null;
  target_pace_sec_mi?: number | null;
}

/** CARDIO-LOC: what a cardio session runs on, resolved by artemis from the
 * location's inventory and carried on the row — the client never picks. */
export interface CardioResolved {
  modality: "row" | "bike" | "treadmill" | "elliptical" | null;
  device: string | null;
  available?: Array<{ modality: string; device: string }>;
  is_substitute?: boolean;
  /** Present only when the location has no cardio at all. */
  reason?: string;
  elsewhere?: string[];
  elsewhere_location?: string;
}

export interface LogExerciseIn {
  plan_id?: number | null;
  /** CARDIO-LOC: copied from the row, so the log records the machine rather
   * than leaving it to be guessed from a display name later. */
  modality?: string | null;
  device?: string | null;
  exercise?: string | null;
  log_type: LogType;
  sets: LogSetIn[];
  notes?: string | null;
  /** When set, the Lambda also INSERTs one session_summary row carrying
   * this RPE in the same transaction. Used by Finish-workout to make
   * the last log + summary a single round-trip. */
  session_rpe?: number | null;
  /** ADHOC-LOG: sent INSTEAD of plan_id for a session started from the library. */
  adhoc_session_type?: string | null;
}

export interface LogRowOut {
  log_id: number;
  plan_id: number | null;
  log_type: LogType;
  exercise: string | null;
  set_num: number | null;
  reps_done: number | null;
  weight_lbs: number | null;
  duration_sec: number | null;
  distance_m: number | null;
  hr_avg: number | null;
  hr_peak: number | null;
  rpe_actual: number | null;
  notes: string | null;
  is_skipped: boolean;
  logged_at: string;
  logged_via: string;
}

export interface LogResponse {
  plan_id: number | null;
  /** ADHOC-LOG: true when the sets were stored unattached to a plan row. */
  adhoc?: boolean;
  inserted: number;
  rows: LogRowOut[];
}

// ---------------------------------------------------------------------------
// GET /api/health/today/logged — completion state for the UI
// ---------------------------------------------------------------------------

export interface LoggedExerciseEntry {
  exercise: string;
  log_type: "strength_set" | "cardio_block";
  set_count: number;
}

export interface LoggedTodayResponse {
  plan_id: number | null;
  exercises: LoggedExerciseEntry[];
  has_session_summary: boolean;
}

export interface LastSet {
  weight_lbs: number | null;
  reps_done: number | null;
  rpe_actual: number | null;
}

export interface LastLoggedEntry {
  exercise: string;
  plan_date: string | null;
  weight_lbs: number | null;
  reps_done: number | null;
  rpe_actual: number | null;
  duration_sec: number | null;
  distance_m: number | null;
  hr_avg: number | null;
  hr_peak: number | null;
  /** Every set of that same session, in order. Absent on older API builds. */
  sets?: LastSet[] | null;
  /** Per-set notes of that row (carries `setting=<n>`). Absent on older API builds. */
  notes?: string | null;
}

export interface LastLoggedResponse {
  by_exercise: Record<string, LastLoggedEntry>;
}

// ---------------------------------------------------------------------------
// GET /api/health/sessions — per-day plan + per-set rows + aggregates
// ---------------------------------------------------------------------------

export interface SessionSetRow {
  log_id: number;
  log_type: "strength_set" | "cardio_block";
  exercise: string | null;
  set_num: number | null;
  reps_done: number | null;
  weight_lbs: number | null;
  duration_sec: number | null;
  distance_m: number | null;
  hr_avg: number | null;
  hr_peak: number | null;
  rpe_actual: number | null;
  notes: string | null;
  is_skipped: boolean;
  logged_at: string;
  logged_via: string;
}

export interface SessionSummaryRow {
  rpe_actual: number | null;
  notes: string | null;
  logged_at: string;
}

export interface OutlierFlags {
  high_rpe_sets: Array<{ exercise: string | null; set_num: number | null; rpe_actual: number }>;
  incomplete: boolean;
  incomplete_logged: number;
  incomplete_planned: number;
  pain_notes: string[];
}

export interface SessionDayRow {
  plan_date: string;
  plan_id: number | null;
  session_type: SessionType | null;
  display_name: string | null;
  phase: number | null;
  week_num: number | null;
  target_rpe: number | null;
  target_hr_zone: number | null;
  is_skipped: boolean;
  is_today: boolean;
  planned_set_count: number;
  logged_set_count: number;
  sets: SessionSetRow[];
  session_summary: SessionSummaryRow | null;
  avg_set_rpe: number | null;
  hr_avg: number | null;
  hr_peak: number | null;
  total_work_sec: number;
  outliers: OutlierFlags;
}

export interface SessionsResponse {
  today: string;
  window_start: string;
  window_end: string;
  days: SessionDayRow[];
}

// ── GD-WEEK: GET /api/health/plan ───────────────────────────────────────────

// SESSION-OPEN (artemis, 2026-11-09): plan rows are suggestions, so a past day
// not taken is `not_done` (neutral), never "missed". `skipped` was already sent
// by the Lambda (MAKEUP-1) and was missing here — the ENUM-EXPAND gap a `never`
// default cannot see. `missed` stays only for a Lambda older than SESSION-OPEN
// (Pages can deploy first); it renders exactly like `not_done`.
export type PlanDayStatus =
  | "done" | "partial" | "not_done" | "skipped" | "missed" | "upcoming" | "today";

export interface LoggedExerciseSummary {
  exercise: string;
  log_type: string;
  sets: number;
  reps: Array<number | null>;
  top_weight_lbs: number | null;
  duration_sec: number | null;
  skipped: number;
}

export interface PlanDay {
  plan_id: number;
  plan_date: string;
  /** EVENING-1: two rows can share a date. Null on rows seeded before it. */
  slot?: "morning" | "evening" | null;
  session_type: SessionType;
  display_name: string | null;
  phase: number;
  week_num: number;
  target_rpe: number | null;
  est_duration_min: number | null;
  location: string | null;
  is_skipped: boolean;
  adjusted: boolean;
  status: PlanDayStatus;
  blocks: Blocks;
  logged: LoggedExerciseSummary[];
  summary_notes: string | null;
}

export interface PlanRangeResponse {
  today: string;
  timezone: string;
  range_from: string;
  range_to: string;
  days: PlanDay[];
}

// ── STATUS-1: GET /api/health/overview ──────────────────────────────────────

export interface ProgramInfo {
  name: string | null;
  phase: number;
  week: number;
  weeks_total: number;
  anchor: string;
  deload_week: number | null;
  weeks_to_deload: number | null;
  week_start: string;
  week_end: string;
  sessions_done: number;
  sessions_planned: number;
  /** Split counts: strength+cardio, then flows. Rest rows are in neither. */
  training_done?: number;
  training_scheduled?: number;
  recovery_done?: number;
  recovery_scheduled?: number;
  source: "state" | "derived";
}

export interface ProgressInfo {
  unit: "sets" | "minutes" | "rest";
  done: number | null;
  planned: number | null;
}

export interface CheckinInfo {
  date: string;
  sleep_hrs: number | null;
  energy: number | null;
  weight_lbs: number | null;
  resting_hr: number | null;
  soreness: Record<string, number>;
  pain: Record<string, number>;
}

export interface TodayOverview {
  date: string;
  day: PlanDay | null;
  progress: ProgressInfo | null;
  checkin: CheckinInfo | null;
  adjustment: { summary: string[]; rules_fired: string[] } | null;
}

export interface TopSetInfo {
  date: string;
  weight_lbs: number | null;
  reps: number | null;
  score: number;
}

export interface StrengthProgressRow {
  exercise: string;
  sessions: number;
  last: TopSetInfo | null;
  previous: TopSetInfo | null;
  best: TopSetInfo | null;
  trend: "up" | "flat" | "down" | null;
  /** Legacy single setting (before named positions). */
  setting: number | null;
  /** Named machine positions from the latest set: {seat, pad, range}. */
  setup?: Record<string, number> | null;
}

export interface PatternInfo {
  id: number;
  exercise: string;
  region: string;
  hits: number;
  exposures: number;
  text: string;
  last_reflection_at: string | null;
}

export interface FlagInfo {
  date: string;
  kind: "missed" | "partial" | "rpe" | "pain" | string;
  text: string;
}

export interface OverviewResponse {
  date: string;
  timezone: string;
  program: ProgramInfo | null;
  week_days: PlanDay[];
  today: TodayOverview;
  strength_progress: StrengthProgressRow[];
  checkins_14d: CheckinInfo[];
  patterns: PatternInfo[];
  flags: FlagInfo[];
  weight_30d: TrendPoint[];
  weight_summary: { first: TrendPoint; latest: TrendPoint; change: number } | null;
  previous_program_end: string | null;
  // STATUS-2. Optional on the client even though the Lambda always sends them:
  // a Pages build can be newer than the deployed Lambda (and has been), and a
  // hard requirement here would blank the whole page over a missing key.
  goals?: Goals | null;
  cardio_detail?: CardioDetail | null;
  nutrition_7d?: NutritionDetail | null;
  sleep_recovery?: SleepRecovery | null;
  /** SESSION-OPEN. Optional for the same reason as STATUS-2's keys. */
  strength_quota?: StrengthQuota | null;
  /** STATUS-3. Optional for the same reason. */
  grid?: GridInfo | null;
}

// ---------------------------------------------------------------------------
// STATUS-2 — goal tiles and detail sections.
//
// Every section carries its own `section.ok`. The screen must render "couldn't
// read X" rather than a zero when it is false: "0 cardio minutes" is an answer
// and "I could not read your cardio" is not, and showing 0 for both turns a
// database problem into a training judgement.
// ---------------------------------------------------------------------------

export interface SectionStatus {
  ok: boolean;
  reason?: string | null;
}

export interface WeightGoal {
  section: SectionStatus;
  avg_7d: number | null;
  change_since_start: number | null;
  lb_per_week: number | null;
  days_7d: number;
  /** STATUS-3: 7-day rolling mean, one point per day for 30 days. Optional:
   * an older Lambda doesn't send it. */
  trend_7d?: TrendPoint[];
}

export interface CardioGoal {
  section: SectionStatus;
  minutes_this_week: number | null;
  minutes_target: number;
  /** Null (not 0) when no cardio log carries a heart rate at all. */
  z2_minutes: number | null;
  z4_minutes: number | null;
  has_zone_data: boolean;
  /** ZONE-0: where the zone split came from. "watch" = per-sample minutes from
   * health.watch_heart_rate; "session_average" = bucketed from one hr_avg per
   * session, which puts a whole interval session in one zone and is therefore
   * labelled rather than presented as equivalent. */
  zone_source?: "watch" | "session_average" | null;
  /** How many of this week's cardio sessions have a usable breakdown, of how
   * many there were — a split covering 1 of 4 must not imply it covered them all. */
  zone_sessions?: number;
  zone_sessions_total?: number;
  /** Read off the next cardio_intervals ROW — the one place the wake job
   * writes the gate's answer. The client never evaluates the gate. */
  interval_gate: "intervals" | "z2_variant" | "unresolved" | null;
  interval_gate_reason: string | null;
  interval_gate_date: string | null;
  /** STATUS-3: TOTAL cardio minutes in the last 7 local days vs the planned
   * minutes in the same days (zone minutes are unavailable — see the Lambda). */
  minutes_7d?: number | null;
  planned_minutes_7d?: number | null;
  /** Rolling 7-day total; the last point equals minutes_7d. */
  trend_7d?: TrendPoint[];
}

export interface StrengthGoal {
  section: SectionStatus;
  sessions_done: number | null;
  sessions_planned: number | null;
  lifts_progressed_14d: number | null;
}

export interface NutritionGoal {
  section: SectionStatus;
  days_logged: number | null;
  days_window: number;
  avg_protein_g: number | null;
  avg_fiber_g: number | null;
  /** Only ever a dietitian's number. Null means no target exists — never a
   * target of zero, and never one Artemis invented. */
  target_protein_g: number | null;
  target_fiber_g: number | null;
  target_set_by: string | null;
  /** STATUS-3: calories against the PLAN (Ryan's own provisional
   * nutrition.target row) — labelled "plan", never a dietitian target. */
  avg_kcal_7d?: number | null;
  plan_kcal?: number | null;
  plan_set_by?: string | null;
  plan_provisional?: boolean | null;
  /** Rolling 7-day mean over LOGGED days. */
  trend_7d?: TrendPoint[];
}

/** STATUS-3: lifted volume (load × reps, lb). Its own read and status. */
export interface StrengthVolume {
  section: SectionStatus;
  total_7d: number | null;
  /** Rolling 7-day total; the last point equals total_7d. */
  trend_7d: TrendPoint[];
}

export interface Goals {
  weight: WeightGoal;
  cardio: CardioGoal;
  strength: StrengthGoal;
  nutrition: NutritionGoal;
  /** STATUS-3. Optional: an older Lambda doesn't send it. */
  strength_volume?: StrengthVolume;
}

/** STATUS-3: Watch workout calories for one date and slot (local start hour;
 * workouts are not matched to plan rows). */
export interface BurnInfo {
  date: string;
  slot: "morning" | "evening";
  kcal: number;
  workouts: number;
}

/** STATUS-3: the 7-day grid — yesterday, today, the next five. */
export interface GridInfo {
  section: SectionStatus;
  start: string | null;
  end: string | null;
  days: PlanDay[];
  burn: BurnInfo[];
}

export interface CardioWeek {
  week_start: string;
  minutes: number;
  sessions: number;
}

export interface CardioDetail {
  section: SectionStatus;
  weeks: CardioWeek[];
  resting_hr: TrendPoint[];
}

export interface NutritionDay {
  day: string;
  kcal: number | null;
  protein_g: number | null;
  fiber_g: number | null;
  items: number;
}

export interface NutritionDetail {
  section: SectionStatus;
  days: NutritionDay[];
}

export interface SleepDay {
  day: string;
  sleep_hrs: number | null;
  resting_hr: number | null;
  energy: number | null;
}

export interface SleepRecovery {
  section: SectionStatus;
  days: SleepDay[];
}

// ---------------------------------------------------------------------------
// SESSION-LIB — GET /api/health/library
// ---------------------------------------------------------------------------

export interface LibrarySession {
  session_type: string;
  display_name: string;
  week_num: number;
  phase: number;
  target_rpe: number | null;
  target_hr_zone: number | null;
  est_duration_min: number | null;
  blocks: Blocks;
}

export interface LibraryLocation {
  key: string;
  display: string;
  sessions: LibrarySession[];
}

/** MAKEUP-2: the one session not done this program week, offered on a rest day. */
export interface MakeupOffer {
  missed_plan_id: number;
  missed_date: string;
  rest_plan_id: number;
  session_type: string;
  display_name: string;
  location_key?: string;
}

export interface MakeupState {
  week_start: string | null;
  not_done: Array<{ plan_id: number; plan_date: string; session_type: string;
                    display_name: string; skipped: boolean }>;
  offer: MakeupOffer | null;
  repeat: boolean;
  offer_blocked?: string;
  /** SESSION-OPEN: MAKEUP-2 is retired; `offer` is always null. */
  retired?: boolean;
}

export type LibraryResponse =
  | { available: false; reason: string }
  | {
      available: true;
      stale: boolean;
      today: string;
      generated_on: string;
      week_num: number;
      today_location_key: string;
      locations: LibraryLocation[];
      makeup?: MakeupState;
    };
