import { fetchDayParts, fetchRecommend, type Recommendation } from "../lib/api";
import { useCallback, useEffect, useState } from "react";
import BottomBar from "../components/BottomBar";
import GoalTiles from "../components/GoalTiles";
import {
  CardioDetailSection,
  NutritionDetailSection,
  SleepRecoverySection,
} from "../components/StatusDetail";
import PlanDayDetail, { sessionName } from "../components/PlanDayDetail";
import { fetchOverview, fetchPlanRange, type FetchOverviewResult, type FetchPlanRangeResult } from "../lib/api";
import type { BarTarget } from "../lib/bottom-bar";
import {
  checkinParts,
  chartGeometry,
  deloadText,
  fmtNum,
  md,
  programTitle,
  progressText,
  scoreList,
  sorenessStrip,
  topSetText,
  TREND_ARROWS,
  type ChartBox,
} from "../lib/overview";
import type {
  CheckinInfo,
  FlagInfo,
  OverviewResponse,
  PatternInfo,
  PlanDay,
  StrengthProgressRow,
  TrendPoint,
} from "../lib/types";
import { addDays, asOfLabel, dayLabel, groupByDate, statusIcon } from "../lib/week";
import { formatSetup } from "../lib/set-notes";
import { strengthLabel } from "../lib/format";
import StatusGrid from "../components/StatusGrid";
import StatusRings from "../components/StatusRings";
import type { DayPartsResponse } from "../lib/rings";
import TrendTiles from "../components/TrendTiles";
import {
  checkinBanner,
  gridColumns,
  goalLines,
  milestones,
  recentSessions,
  shortDow,
} from "../lib/status3";

// ---------------------------------------------------------------------------
// STATUS-1 — the Status page. One read (/api/health/overview), scoped to the
// current program; the page scrolls, no card has a fixed height. Read-only.
// ---------------------------------------------------------------------------

interface Props {
  onNavigate: (target: BarTarget) => void;
  /** RECOMMEND: the tile opens Sessions. */
  onOpenSessions?: () => void;
}

/** RECOMMEND — "Recommended now" at the top of Status, from the same endpoint
 * Sessions reads, so the two cannot disagree. Unavailable = no tile. */
function RecommendTile({ rec, onOpen }: { rec: Recommendation | null; onOpen?: () => void }) {
  // STATUS-3: the screen fetches /recommend once and hands it to both this
  // tile and the grid's Recommended row, so the two cannot disagree.
  if (!rec?.available || !rec.label) return null;
  const label = rec.primary === "strength" && rec.strength
    ? strengthLabel(rec.strength) : rec.label;
  return (
    <button type="button" className="btn status-rec" data-testid="status-rec" onClick={onOpen}>
      <span className="quick-rec-tag">Recommended now</span>
      <span className="status-rec-label">{label}</span>
      {rec.reason && <span className="status-rec-why">{rec.reason}</span>}
    </button>
  );
}

type View = { kind: "page" } | { kind: "day"; day: PlanDay } | { kind: "previous" };

/** STATUS-3: one collapsed section. Closed by default; an open one spans the
 * row so its body is never penned into a quarter of the screen. */
function Fold({ title, summary, testId, children }: {
  title: string; summary: string; testId: string; children: React.ReactNode;
}) {
  return (
    <details className="st3-fold" data-testid={testId}>
      <summary data-testid={`${testId}-summary`}>
        <span className="st3-fold-title">{title}</span>
        <span className="st3-fold-sum">{summary}</span>
      </summary>
      <div className="st3-fold-body">{children}</div>
    </details>
  );
}

/** STATUS-3: the @artemis check-in alert. Amber until 04:30 in the ACTIVE
 * timezone, red from then on; gone once today's check-in is logged. */
function CheckinBanner({ data }: { data: OverviewResponse }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    // A clock, not a poll: it only re-evaluates the colour. The check-in
    // itself is re-read on focus, like the rest of the page.
    const t = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(t);
  }, []);
  const state = checkinBanner(data, now);
  if (!state) return null;
  return (
    <div className={`st3-checkin st3-checkin--${state}`} data-testid="checkin-banner"
         data-state={state} role="alert">
      <strong>No check-in yet.</strong> Tell @artemis how you slept, your weight and anything sore.
    </div>
  );
}

export default function StatusScreen({ onNavigate, onOpenSessions }: Props) {
  const [result, setResult] = useState<FetchOverviewResult | null>(null);
  const [view, setView] = useState<View>({ kind: "page" });
  const [rec, setRec] = useState<Recommendation | null>(null);

  const [parts, setParts] = useState<DayPartsResponse | null>(null);

  const load = useCallback(async () => {
    void fetchDayParts().then(setParts);
    setResult(await fetchOverview());
  }, []);

  // Fetch on open and on focus — never polled.
  useEffect(() => {
    void load();
    const onVisible = () => {
      if (document.visibilityState === "visible") void load();
    };
    window.addEventListener("focus", onVisible);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("focus", onVisible);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [load]);

  const data = result?.status === "ok" ? result.data : null;

  // /recommend once the page has something to show, as RecommendTile always
  // did — one read, shared by the grid and the tile in "More detail".
  const loaded = data != null;
  useEffect(() => {
    if (!loaded) return;
    let live = true;
    void fetchRecommend().then((r) => { if (live) setRec(r); });
    return () => { live = false; };
  }, [loaded]);

  if (view.kind === "day") {
    return (
      <div className="screen peek peek--day" data-testid="status-day">
        <header className="peek-head"><div className="h2 peek-title">{dayLabel(view.day.plan_date)}</div></header>
        <div className="peek-body">
          <PlanDayDetail day={view.day} today={data?.date ?? view.day.plan_date} />
        </div>
        <BottomBar view="day" onNavigate={onNavigate} />
      </div>
    );
  }

  if (view.kind === "previous" && data?.program) {
    return (
      <PreviousProgram
        anchor={data.program.anchor}
        end={data.previous_program_end}
        today={data.date}
        onBack={() => setView({ kind: "page" })}
        onNavigate={onNavigate}
      />
    );
  }

  return (
    <div className="status2" data-testid="status-page">
      {result?.status === "ok" && result.stale && (
        <div className="banner status-stale" data-testid="status-stale" role="status">
          Offline — {asOfLabel(result.asOf)}
        </div>
      )}
      {result === null && <div className="muted">Loading…</div>}
      {result?.status === "error" && (
        <div className="status-error" data-testid="status-error">Couldn't load status ({result.message}).</div>
      )}
      {data && (
        <>
        {/* STATUS-3: one screen, no scrolling for daily use. The check-in
            alert, the 7-day grid, four trend tiles, then everything else
            folded shut. */}
        <CheckinBanner data={data} />
        {/* STATUS-RINGS: absent until the server has /day-parts. */}
        {parts && <StatusRings parts={parts} goals={data.goals} today={data.date}
                               compact={!!data.grid?.days.length} />}
        {data.grid?.section.ok === false ? (
          <div className="status-error" data-testid="grid-unreadable">
            {data.grid.section.reason ?? "couldn't read the plan"}
          </div>
        ) : data.grid && data.grid.days.length === 0 ? (
          // No plan rows on any of the seven days: a grid of blanks says nothing.
          <RecommendTile rec={rec} onOpen={onOpenSessions} />
        ) : data.grid ? (
          <StatusGrid
            columns={gridColumns(data.grid, data.date, rec)}
            onOpenDay={(day) => setView({ kind: "day", day })}
            onOpenSessions={onOpenSessions}
          />
        ) : (
          <div className="muted" data-testid="grid-missing">The 7-day grid needs the newer API.</div>
        )}
        <TrendTiles goals={data.goals} />
        <div className="st3-folds">
          <MilestonesFold data={data} />
          <GoalsFold data={data} />
          <RecentFold data={data} onOpen={(day) => setView({ kind: "day", day })} />
          <Fold title="More detail" summary="program, week, check-ins, flags" testId="st3-more">
        {/* Everything the page showed before STATUS-3, intact, behind one
            fold: nothing was dropped, it is just not daily. */}
        <RecommendTile rec={rec} onOpen={onOpenSessions} />
        {data.goals && <GoalTiles goals={data.goals} />}
        <div className="status-grid">
          <div className="status-col">
            <ProgramSection data={data} />
            <WeekSection data={data} onOpen={(day) => setView({ kind: "day", day })} />
            <TodaySection data={data} />
            {data.cardio_detail && (
              <Section title="Cardio" subtitle="weekly minutes and resting HR" testId="st-cardio-detail">
                <CardioDetailSection detail={data.cardio_detail} />
              </Section>
            )}
            {data.nutrition_7d && (
              <Section title="Nutrition" subtitle="last 7 days" testId="st-nutrition-detail">
                <NutritionDetailSection detail={data.nutrition_7d} />
              </Section>
            )}
            {/* Body weight sits with cardio and nutrition: it is the outcome
                those two move, and it evens the columns out — the right one ran
                ~600px longer than the left once the details were split. */}
            <WeightSection data={data} />
          </div>
          <div className="status-col">
            {/* Sleep, strength and the flags live in the right column. It was
                EMPTY in landscape while every detail section queued up on the
                left -- half the iPad showing nothing, on a device that spends
                its life in landscape on the rack. */}
            {data.sleep_recovery && (
              <Section title="Sleep & recovery" subtitle="sleep, resting HR, energy" testId="st-sleep">
                <SleepRecoverySection detail={data.sleep_recovery} />
              </Section>
            )}
            <StrengthSection rows={data.strength_progress} />
            <CheckinSection checkins={data.checkins_14d} />
            {data.patterns.length > 0 && <PatternSection patterns={data.patterns} />}
            <FlagSection flags={data.flags} />
            {data.previous_program_end && (
              <button
                type="button"
                className="btn status-previous"
                data-testid="previous-program"
                onClick={() => setView({ kind: "previous" })}
              >
                Previous program
              </button>
            )}
          </div>
        </div>
          </Fold>
        </div>
        </>
      )}
      <BottomBar view="status" onNavigate={onNavigate} />
    </div>
  );
}

function MilestonesFold({ data }: { data: OverviewResponse }) {
  const items = milestones(data);
  return (
    <Fold title="PRs and milestones" testId="st3-prs"
          summary={items.length ? items[0].text : "keep logging — bests show up here"}>
      {items.length ? (
        <ul className="st-list">{items.map((m) => <li key={m.key}>{m.text}</li>)}</ul>
      ) : <div className="muted">No new bests or streaks yet.</div>}
    </Fold>
  );
}

function GoalsFold({ data }: { data: OverviewResponse }) {
  const lines = goalLines(data);
  return (
    <Fold title="Goals and targets" testId="st3-goals"
          summary={lines.length ? lines[0].text : "progress shows here"}>
      {lines.length ? (
        <ul className="st-list">{lines.map((l) => <li key={l.key}>{l.text}</li>)}</ul>
      ) : <div className="muted">Nothing to report yet.</div>}
    </Fold>
  );
}

function RecentFold({ data, onOpen }: { data: OverviewResponse; onOpen: (d: PlanDay) => void }) {
  const rows = recentSessions(data);
  return (
    <Fold title="Recent sessions" testId="st3-recent"
          summary={rows.length ? `${rows.length} done · latest ${rows[0].name}` : "none logged yet"}>
      {rows.length ? (
        <ul className="st-list">
          {rows.map((r) => (
            <li key={r.row.plan_id}>
              <button type="button" className="st3-recent" onClick={() => onOpen(r.row)}>
                <span>{shortDow(r.row.plan_date)} {md(r.row.plan_date)}</span>
                <span>{r.name}</span>
                <span className="dim">{r.row.status === "done" ? "Done" : "Partial"}{r.kcal != null ? ` · ${r.kcal} kcal` : ""}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : <div className="muted">No sessions logged in this window.</div>}
    </Fold>
  );
}

function Section({ title, subtitle, testId, children }: {
  title: string; subtitle?: string; testId: string; children: React.ReactNode;
}) {
  return (
    <section className="st-section" data-testid={testId} aria-label={title}>
      <header className="st-head">
        <h2 className="st-title">{title}</h2>
        {subtitle && <div className="st-sub">{subtitle}</div>}
      </header>
      <div className="st-body">{children}</div>
    </section>
  );
}

// 1 ── Program header ───────────────────────────────────────────────────────

export function ProgramSection({ data }: { data: OverviewResponse }) {
  const p = data.program;
  if (!p) {
    return (
      <Section title="Program" testId="st-program">
        <div className="muted">No program on the calendar.</div>
      </Section>
    );
  }
  const deload = deloadText(p);
  return (
    <Section title={programTitle(p)} testId="st-program">
      <ul className="st-facts">
        <li><span className="st-label">Started</span> {md(p.anchor)}</li>
        {deload && <li><span className="st-label">Deload</span> {deload}</li>}
        <li>
          {/* Split (2026-09-25): a flow is a scheduled session but not
              training, so one figure meant two things. Rest rows count
              toward neither. Older payloads without the split fall back to
              the single figure rather than rendering "undefined". */}
          <span className="st-label">This week</span>{" "}
          {p.training_scheduled != null && p.recovery_scheduled != null ? (
            <>
              Training {p.training_done ?? 0}/{p.training_scheduled}
              {" · "}
              Recovery {p.recovery_done ?? 0}/{p.recovery_scheduled}
            </>
          ) : (
            <>{p.sessions_done} / {p.sessions_planned} sessions done</>
          )}
        </li>
      </ul>
    </Section>
  );
}

// 2 ── This week ─────────────────────────────────────────────────────────────

export function WeekSection({ data, onOpen }: { data: OverviewResponse; onOpen: (d: PlanDay) => void }) {
  const p = data.program;
  const sub = p ? `${dayLabel(p.week_start)} – ${dayLabel(p.week_end)}` : undefined;
  return (
    <Section title="This week" subtitle={sub} testId="st-week">
      {data.week_days.length === 0 ? (
        <div className="muted">No sessions planned this week.</div>
      ) : (
        <div className="st-tiles">
          {/* EVENING-1: a date can carry two rows. The DATE heads the group
              once, with a labelled sub-line per slot, so a rest morning beside
              an evening flow stops reading as two duplicate days. */}
          {[...groupByDate(data.week_days)].map(([date, rows]) => {
            const today = date === data.date;
            const showSlots = rows.length > 1;
            return (
              <div key={date} className={`st-tile-group${today ? " st-tile-group--today" : ""}`}
                   data-testid={`st-day-${date}`}>
                <span className="st-tile-day" aria-current={today ? "date" : undefined}>
                  {dayLabel(date)}
                </span>
                {rows.map((d) => {
                  const st = statusIcon(d.status);
                  return (
                    <button
                      key={d.plan_id}
                      type="button"
                      className="st-tile"
                      data-testid={`st-tile-${date}${showSlots && d.slot ? `-${d.slot}` : ""}`}
                      aria-label={`${dayLabel(date)}${showSlots && d.slot ? `, ${d.slot}` : ""}, ${sessionName(d)}, ${st.label}${d.adjusted ? ", adjusted" : ""}`}
                      onClick={() => onOpen(d)}
                    >
                      {showSlots && d.slot && (
                        <span className="st-tile-slot">{d.slot === "evening" ? "Evening" : "Morning"}</span>
                      )}
                      <span className="st-tile-name">{sessionName(d)}</span>
                      <span className={`st-tile-icon ds--${d.status}`}>{st.icon}</span>
                      {d.adjusted && <span className="badge badge--adjusted">Adjusted</span>}
                    </button>
                  );
                })}
              </div>
            );
          })}
        </div>
      )}
    </Section>
  );
}

// 3 ── Today ────────────────────────────────────────────────────────────────

export function TodaySection({ data }: { data: OverviewResponse }) {
  const t = data.today;
  const day = t.day;
  const parts = checkinParts(t.checkin);
  return (
    <Section title="Today" subtitle={dayLabel(t.date)} testId="st-today">
      {day ? (
        <>
          <div className="st-today-name">
            {sessionName(day)} <span className={`day-status ds--${day.status}`}>{statusIcon(day.status).label}</span>
          </div>
          <div className="st-progress" data-testid="st-progress">{progressText(t.progress)}</div>
        </>
      ) : (
        <div className="muted">Nothing planned today.</div>
      )}
      <div className="st-sub-title">Morning check-in</div>
      {t.checkin ? (
        <ul className="st-facts" data-testid="st-checkin">
          {parts.length > 0 && <li>{parts.join(" · ")}</li>}
          {Object.keys(t.checkin.soreness).length > 0 && (
            <li><span className="st-label">Soreness</span> {scoreList(t.checkin.soreness)}</li>
          )}
          {Object.keys(t.checkin.pain).length > 0 && (
            <li><span className="st-label st-label--pain">Pain</span> {scoreList(t.checkin.pain)}</li>
          )}
        </ul>
      ) : (
        <div className="muted" data-testid="st-checkin-empty">No check-in yet</div>
      )}
      {t.adjustment && t.adjustment.summary.length > 0 && (
        <div className="st-adjust" data-testid="st-adjustment">
          <span className="badge badge--adjusted">Adjusted</span>
          {t.adjustment.summary.map((s) => <div key={s}>{s}</div>)}
        </div>
      )}
    </Section>
  );
}

// 4 ── Strength progress ────────────────────────────────────────────────────

export function StrengthSection({ rows }: { rows: StrengthProgressRow[] }) {
  return (
    <Section title="Strength progress" subtitle="top set by load × reps" testId="st-strength">
      {rows.length === 0 ? (
        <div className="muted">No strength exercises this week.</div>
      ) : (
        // STATUS-2: collapsed by default. It is the longest thing on the page
        // and the least often wanted -- the goal tiles above answer "how is it
        // going", and this answers "show me every lift", which is a deliberate
        // act. <details> keeps it keyboard- and screen-reader-navigable for free.
        <details className="st-collapse" data-testid="st-strength-details">
          <summary data-testid="st-strength-summary">
            {rows.length} exercise{rows.length === 1 ? "" : "s"} — show table
          </summary>
        <div className="table-scroll" data-testid="st-strength-scroll">
          <table className="st-table">
            <thead>
              <tr>
                <th scope="col">Exercise</th>
                <th scope="col">Last</th>
                <th scope="col">Previous</th>
                <th scope="col">Trend</th>
                <th scope="col">Best</th>
                <th scope="col">Machine setup</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const tr = r.trend ? TREND_ARROWS[r.trend] : null;
                return (
                  <tr key={r.exercise}>
                    <th scope="row">{r.exercise}</th>
                    <td>
                      <TopSetCell t={r.last} />
                      {!r.last && <div className="st-cell-note">not yet logged</div>}
                    </td>
                    <td><TopSetCell t={r.previous} /></td>
                    <td>
                      {tr ? <span className={`st-trend st-trend--${r.trend}`} aria-label={tr.label} title={tr.label}>{tr.arrow}</span> : "—"}
                    </td>
                    <td><TopSetCell t={r.best} /></td>
                    <td>{formatSetup(r.setup) || (r.setting != null ? `seat ${fmtNum(r.setting)}` : "—")}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        </details>
      )}
    </Section>
  );
}

/** "180 lb × 12" over "9/16" — narrow enough for six columns in landscape. */
function TopSetCell({ t }: { t: StrengthProgressRow["last"] }) {
  if (!t) return <>—</>;
  const text = topSetText(t);                 // "9/16 · 180 lb × 12"
  const [date, load] = text.split(" · ");
  return (
    <span className="st-topset" title={text}>
      <span className="st-topset-load">{load}</span>
      <span className="st-topset-date">{date}</span>
    </span>
  );
}

// 5 ── Check-in trends ──────────────────────────────────────────────────────

const SPARK: ChartBox = { width: 300, height: 96, left: 36, right: 8, top: 8, bottom: 20 };

function Spark({ title, unit, points, fixed, testId, from, to }: {
  title: string; unit: string; points: TrendPoint[]; fixed?: [number, number]; testId: string;
  from: string; to: string;
}) {
  const g = chartGeometry(points, SPARK, { fixed, pad: fixed ? undefined : 1, from, to });
  return (
    <figure className="st-spark" data-testid={testId}>
      <figcaption>{title} <span className="st-unit">({unit})</span></figcaption>
      {points.length === 0 ? (
        <div className="muted">No readings</div>
      ) : (
        <svg viewBox={`0 0 ${SPARK.width} ${SPARK.height}`} role="img" aria-label={`${title}, ${points.length} readings`}>
          <rect x={g.plot.x0} y={g.plot.y0} width={g.plot.x1 - g.plot.x0} height={g.plot.y1 - g.plot.y0} className="st-plot" />
          {g.yTicks.map((t) => (
            <text key={t.value} x={g.plot.x0 - 6} y={t.y + 4} textAnchor="end" className="st-axis">{fmtNum(t.value)}</text>
          ))}
          <text x={g.plot.x0} y={SPARK.height - 4} className="st-axis">{md(from)}</text>
          <text x={g.plot.x1} y={SPARK.height - 4} textAnchor="end" className="st-axis">{md(to)}</text>
          {g.path && <path d={g.path} className="st-line" />}
          {g.dots.map((d) => <circle key={d.date} cx={d.x} cy={d.y} r={3.5} className="st-dot" />)}
        </svg>
      )}
    </figure>
  );
}

export function CheckinSection({ checkins }: { checkins: CheckinInfo[] }) {
  if (checkins.length === 0) {
    return (
      <Section title="Check-in trends" subtitle="last 14 days" testId="st-checkins">
        <div className="muted">No check-ins yet this program.</div>
      </Section>
    );
  }
  const from = checkins[0].date;
  const to = checkins[checkins.length - 1].date;
  const series = (f: (c: CheckinInfo) => number | null): TrendPoint[] =>
    checkins.flatMap((c) => (f(c) != null ? [{ date: c.date, value: f(c)! }] : []));
  const strip = sorenessStrip(checkins);
  return (
    <Section title="Check-in trends" subtitle="last 14 days" testId="st-checkins">
      <div className="st-sparks">
        <Spark title="Sleep" unit="hours" points={series((c) => c.sleep_hrs)} testId="spark-sleep" from={from} to={to} />
        <Spark title="Energy" unit="0–5" points={series((c) => c.energy)} fixed={[0, 5]} testId="spark-energy" from={from} to={to} />
        <Spark title="Weight" unit="lb" points={series((c) => c.weight_lbs)} testId="spark-weight" from={from} to={to} />
      </div>
      <div className="st-sub-title">Soreness &amp; pain (0–5)</div>
      {strip.length === 0 ? (
        <div className="muted">No soreness or pain reported.</div>
      ) : (
        <div className="table-scroll" data-testid="st-strip">
          <table className="st-strip">
            <thead>
              <tr>
                <th scope="col">Region</th>
                {checkins.map((c) => <th key={c.date} scope="col">{md(c.date)}</th>)}
              </tr>
            </thead>
            <tbody>
              {strip.map((row) => (
                <tr key={row.key}>
                  <th scope="row">
                    {row.region} <span className={`st-kind st-kind--${row.kind}`}>{row.kind === "pain" ? "pain" : "sore"}</span>
                  </th>
                  {row.cells.map((c) => (
                    <td
                      key={c.date}
                      className={`st-cell st-cell--${row.kind}`}
                      data-level={c.value ?? ""}
                      aria-label={c.value == null ? "not reported" : `${row.region} ${row.kind} ${c.value} of 5`}
                    >
                      {c.value ?? ""}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  );
}

// 6 ── Patterns ─────────────────────────────────────────────────────────────

export function PatternSection({ patterns }: { patterns: PatternInfo[] }) {
  return (
    <Section title="Patterns" subtitle="counts only — not causes" testId="st-patterns">
      <ul className="st-list">
        {patterns.map((p) => (
          <li key={p.id}>
            {p.text}
            <div className="st-cell-note">
              {p.last_reflection_at ? `Last reflection ${md(p.last_reflection_at.slice(0, 10))}` : "No reflection yet"}
            </div>
          </li>
        ))}
      </ul>
    </Section>
  );
}

// 7 ── Flags ────────────────────────────────────────────────────────────────

export function FlagSection({ flags }: { flags: FlagInfo[] }) {
  return (
    <Section title="Flags" subtitle="data only" testId="st-flags">
      {flags.length === 0 ? (
        <div className="muted" data-testid="st-flags-empty">Nothing flagged</div>
      ) : (
        <ul className="st-list">
          {flags.map((f, i) => (
            <li key={`${f.date}-${i}`} className={`st-flag st-flag--${f.kind}`}>{f.text}</li>
          ))}
        </ul>
      )}
    </Section>
  );
}

// 8 ── Body weight ──────────────────────────────────────────────────────────

export const WEIGHT_BOX: ChartBox = { width: 560, height: 220, left: 56, right: 16, top: 12, bottom: 28 };

export function WeightSection({ data }: { data: OverviewResponse }) {
  const pts = data.weight_30d;
  const s = data.weight_summary;
  const from = addDays(data.date, -29);
  const g = chartGeometry(pts, WEIGHT_BOX, { pad: 3, from, to: data.date });
  return (
    <Section title="Body weight" subtitle="last 30 days" testId="st-weight">
      {pts.length === 0 ? (
        <div className="muted">No weight readings in the last 30 days.</div>
      ) : (
        <>
          <svg
            className="st-weight-chart"
            viewBox={`0 0 ${WEIGHT_BOX.width} ${WEIGHT_BOX.height}`}
            role="img"
            aria-label={`Body weight, ${pts.length} reading${pts.length === 1 ? "" : "s"}`}
            data-testid="weight-chart"
          >
            <rect x={g.plot.x0} y={g.plot.y0} width={g.plot.x1 - g.plot.x0} height={g.plot.y1 - g.plot.y0} className="st-plot" />
            {g.yTicks.map((t) => (
              <text key={t.value} x={g.plot.x0 - 8} y={t.y + 5} textAnchor="end" className="st-axis">
                {fmtNum(t.value)} lb
              </text>
            ))}
            <text x={g.plot.x0} y={WEIGHT_BOX.height - 6} className="st-axis">{md(from)}</text>
            <text x={g.plot.x1} y={WEIGHT_BOX.height - 6} textAnchor="end" className="st-axis">{md(data.date)}</text>
            {g.path && <path d={g.path} className="st-line" data-testid="weight-line" />}
            {g.dots.map((d) => <circle key={d.date} cx={d.x} cy={d.y} r={5} className="st-dot" data-testid="weight-dot" />)}
          </svg>
          {s && (
            <ul className="st-facts" data-testid="weight-summary">
              <li><span className="st-label">First</span> {fmtNum(s.first.value)} lb ({md(s.first.date)})</li>
              <li><span className="st-label">Latest</span> {fmtNum(s.latest.value)} lb ({md(s.latest.date)})</li>
              <li><span className="st-label">Change</span> {s.change > 0 ? "+" : s.change < 0 ? "−" : ""}{fmtNum(Math.abs(s.change))} lb</li>
            </ul>
          )}
        </>
      )}
    </Section>
  );
}

// ── Previous program (read-only list) ──────────────────────────────────────

function PreviousProgram({ anchor, end, today, onBack, onNavigate }: {
  anchor: string; end: string | null; today: string; onBack: () => void;
  onNavigate: (t: BarTarget) => void;
}) {
  const last = end ?? addDays(anchor, -1);
  const [pages, setPages] = useState<string[]>([last]);
  const [results, setResults] = useState<Record<string, FetchPlanRangeResult>>({});
  useEffect(() => {
    for (const p of pages) {
      if (results[p]) continue;
      void fetchPlanRange(addDays(p, -13), p).then((r) => setResults((cur) => ({ ...cur, [p]: r })));
    }
  }, [pages, results]);
  const days = pages.flatMap((p) => {
    const r = results[p];
    return r?.status === "ok" ? [...r.data.days].reverse() : [];
  });
  return (
    <div className="screen peek peek--week" data-testid="status-previous">
      <header className="peek-head"><div className="h2 peek-title">Previous program</div></header>
      <div className="peek-body">
        <button type="button" className="btn status-previous" onClick={onBack}>Back to Status</button>
        <ol className="week-list st-previous-list">
          {days.map((d) => (
            <li key={d.plan_date} className="st-previous-row">
              <span className="week-day">{dayLabel(d.plan_date)}</span>
              <span>{sessionName(d)}</span>
              <span className="dim">P{d.phase} W{d.week_num}</span>
              <span className={`ds--${d.status}`}>{statusIcon(d.status).icon}</span>
            </li>
          ))}
        </ol>
        {days.length === 0 && <div className="muted">Loading…</div>}
        <button
          type="button"
          className="btn status-previous"
          onClick={() => setPages((ps) => [...ps, addDays(ps[ps.length - 1], -14)])}
        >
          Older
        </button>
        <div className="dim">Read-only · before {md(anchor)} · today {md(today)}</div>
      </div>
      <BottomBar view="status" onNavigate={onNavigate} />
    </div>
  );
}
