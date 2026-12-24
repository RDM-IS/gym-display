import type {
  LastLoggedResponse,
  LibraryResponse,
  LogExerciseIn,
  LogResponse,
  LoggedTodayResponse,
  NoPlanResponse,
  OverviewResponse,
  Plan,
  PlanRangeResponse,
  SessionsResponse,
  StatusResponse,
} from "./types";
import type {
  MacrosResponse,
  PantryResponse,
  PrepBoardResponse,
  PrepStepPayload,
  PrepStepsResponse,
  ShoppingResponse,
} from "./prep";
import type { DayPartsResponse } from "./rings";
import type { WeekProgram } from "./week-program";
import type { RcPrescriptionResponse } from "./row-circuit";
import type { RcUnit } from "./units";
import {
  SessionExpiredError,
  isSessionExpiredResponse,
  markSessionExpired,
} from "./session";

// Production always calls the same-origin /api proxy, which sits behind
// Cloudflare Access and attaches the key server-side. A direct upstream URL
// and key are honoured ONLY under `vite dev` (local, no proxy) — the DEV
// branch is statically false in a production build, so neither value can be
// inlined into the shipped bundle even if VITE_* vars are set in Pages.
const API_BASE = import.meta.env.DEV
  ? (import.meta.env.VITE_API_BASE_URL ?? "").replace(/\/$/, "")
  : "";
const API_KEY = import.meta.env.DEV ? import.meta.env.VITE_API_KEY ?? "" : "";

/**
 * Every /api call goes through here. `redirect: "manual"` turns a Cloudflare
 * Access login redirect into an opaque-redirect response we can recognise,
 * instead of a cross-origin CORS failure that looks like being offline.
 * A lapsed session flips the global banner and throws SessionExpiredError.
 */
async function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  if (!headers.has("Accept")) headers.set("Accept", "application/json");
  if (API_KEY) headers.set("X-API-Key", API_KEY);
  const res = await fetch(`${API_BASE}${path}`, { ...init, headers, redirect: "manual" });
  if (await isSessionExpiredResponse(res)) {
    markSessionExpired();
    throw new SessionExpiredError();
  }
  return res;
}

export type FetchTodayResult =
  | { status: "ok"; plan: Plan }
  | { status: "no_plan"; message: string }
  | { status: "error"; message: string };

export async function fetchTodayPlan(): Promise<FetchTodayResult> {
  try {
    const res = await apiFetch("/api/health/today");
    if (res.status === 404) {
      const body = (await res.json().catch(() => null)) as NoPlanResponse | null;
      return {
        status: "no_plan",
        message: body?.fallback ?? "No plan for today.",
      };
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const plan = (await res.json()) as Plan;
    return { status: "ok", plan };
  } catch (err) {
    return {
      status: "error",
      message: err instanceof Error ? err.message : "Failed to load plan.",
    };
  }
}

export type FetchStatusResult =
  | { status: "ok"; data: StatusResponse }
  | { status: "error"; message: string };

export async function fetchStatus(): Promise<FetchStatusResult> {
  try {
    const res = await apiFetch("/api/health/status");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as StatusResponse;
    return { status: "ok", data };
  } catch (err) {
    return {
      status: "error",
      message: err instanceof Error ? err.message : "Failed to load status.",
    };
  }
}

// ---------------------------------------------------------------------------
// Logging — POST /log + GET /today/logged
// ---------------------------------------------------------------------------
// Same-origin requests (gym.rdm.is/api/...) carry Cloudflare Access cookies
// automatically. No `credentials: "include"` needed; no cookie clearing in
// this client.

export type PostLogResult =
  | { status: "ok"; data: LogResponse }
  /** retryable: keep the body queued and resend later (network failure, 5xx,
   * 408/429, or an auth problem that a sign-in or key fix will clear).
   * sessionExpired: the Access session lapsed — hold until reload. */
  | { status: "error"; message: string; retryable: boolean; sessionExpired?: boolean };

function isRetryableStatus(status: number): boolean {
  // 401/403 are held, not dropped: a lapsed session or a key mid-rotation is
  // fixed out-of-band, and the set must still land once it is.
  return status >= 500 || status === 408 || status === 429 || status === 401 || status === 403;
}

export async function postLog(
  body: LogExerciseIn,
  opts: { keepalive?: boolean } = {},
): Promise<PostLogResult> {
  // A fetch that throws (offline, DNS, CORS abort) is retryable by default.
  let retryable = true;
  try {
    const res = await apiFetch("/api/health/log", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      // keepalive lets a log sent while the page is hiding/closing finish.
      ...(opts.keepalive ? { keepalive: true } : {}),
    });
    if (!res.ok) {
      retryable = isRetryableStatus(res.status);
      let msg = `HTTP ${res.status}`;
      try {
        const j = await res.json();
        const detail = (j as { detail?: unknown }).detail;
        if (detail && typeof detail === "object") {
          msg = JSON.stringify(detail);
        } else if (typeof detail === "string") {
          msg = detail;
        }
      } catch {
        /* keep HTTP status */
      }
      throw new Error(msg);
    }
    const data = (await res.json()) as LogResponse;
    return { status: "ok", data };
  } catch (err) {
    if (err instanceof SessionExpiredError) {
      return { status: "error", message: err.message, retryable: true, sessionExpired: true };
    }
    return {
      status: "error",
      message: err instanceof Error ? err.message : "Failed to log.",
      retryable,
    };
  }
}

export type FetchLoggedResult =
  | { status: "ok"; data: LoggedTodayResponse }
  | { status: "error"; message: string };

export async function fetchLoggedToday(): Promise<FetchLoggedResult> {
  try {
    const res = await apiFetch("/api/health/today/logged");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as LoggedTodayResponse;
    return { status: "ok", data };
  } catch (err) {
    return {
      status: "error",
      message: err instanceof Error ? err.message : "Failed to load logged state.",
    };
  }
}

export type FetchLastLoggedResult =
  | { status: "ok"; data: LastLoggedResponse }
  | { status: "error"; message: string };

/** Batch lookup of most-recent prior set per exercise. Used to pre-fill
 * stepper defaults so the common case needs zero edits. Empty list →
 * skips the network call and returns an empty map. */
export type FetchSessionsResult =
  | { status: "ok"; data: SessionsResponse }
  | { status: "error"; message: string };

/** Per-day plan + per-set rows + computed aggregates for the Status page.
 * Default 7 days, server clamps to MAX 30. */
export async function fetchSessions(days = 7): Promise<FetchSessionsResult> {
  try {
    const res = await apiFetch(`/api/health/sessions?days=${days}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as SessionsResponse;
    return { status: "ok", data };
  } catch (err) {
    return {
      status: "error",
      message: err instanceof Error ? err.message : "Failed to load sessions.",
    };
  }
}

export async function fetchLastLogged(exerciseNames: string[]): Promise<FetchLastLoggedResult> {
  const clean = exerciseNames.map((n) => n.trim()).filter(Boolean);
  if (clean.length === 0) {
    return { status: "ok", data: { by_exercise: {} } };
  }
  try {
    const qs = encodeURIComponent(clean.join(","));
    const res = await apiFetch(`/api/health/last_logged?exercises=${qs}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as LastLoggedResponse;
    return { status: "ok", data };
  } catch (err) {
    return {
      status: "error",
      message: err instanceof Error ? err.message : "Failed to load last-logged.",
    };
  }
}

// ── GD-WEEK: read-only plan range, cached for offline ────────────────────────

export type FetchPlanRangeResult =
  | { status: "ok"; data: PlanRangeResponse; asOf: Date; stale: boolean }
  | { status: "error"; message: string };

const RANGE_CACHE_PREFIX = "gd_plan_range:";

function rangeKey(from: string, to: string): string {
  return `${RANGE_CACHE_PREFIX}${from}:${to}`;
}

/** GET /api/health/plan for [from, to]. Fetched when a view opens (no
 * polling). On failure the last successful copy is returned, marked stale
 * with the time it was fetched. */
export async function fetchPlanRange(from: string, to: string): Promise<FetchPlanRangeResult> {
  try {
    const headers: Record<string, string> = { Accept: "application/json" };
    if (API_KEY) headers["X-API-Key"] = API_KEY;
    const qs = `from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;
    const res = await fetch(`${API_BASE}/api/health/plan?${qs}`, { headers });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as PlanRangeResponse;
    const asOf = new Date();
    try {
      localStorage.setItem(rangeKey(from, to), JSON.stringify({ at: asOf.toISOString(), data }));
    } catch {
      /* storage full or blocked — still return live data */
    }
    return { status: "ok", data, asOf, stale: false };
  } catch (err) {
    try {
      const raw = localStorage.getItem(rangeKey(from, to));
      if (raw) {
        const cached = JSON.parse(raw) as { at: string; data: PlanRangeResponse };
        return { status: "ok", data: cached.data, asOf: new Date(cached.at), stale: true };
      }
    } catch {
      /* fall through */
    }
    return {
      status: "error",
      message: err instanceof Error ? err.message : "Failed to load the plan.",
    };
  }
}

// ── STATUS-1: the Status page in one read, cached for offline ────────────────

export type FetchOverviewResult =
  | { status: "ok"; data: OverviewResponse; asOf: Date; stale: boolean }
  | { status: "error"; message: string };

const OVERVIEW_CACHE_KEY = "gd_overview";

export async function fetchOverview(): Promise<FetchOverviewResult> {
  try {
    const headers: Record<string, string> = { Accept: "application/json" };
    if (API_KEY) headers["X-API-Key"] = API_KEY;
    const res = await fetch(`${API_BASE}/api/health/overview`, { headers });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as OverviewResponse;
    if (!data || typeof data.date !== "string" || !Array.isArray(data.week_days) || !data.today) {
      throw new Error("unexpected response");
    }
    const asOf = new Date();
    try {
      localStorage.setItem(OVERVIEW_CACHE_KEY, JSON.stringify({ at: asOf.toISOString(), data }));
    } catch {
      /* storage blocked — still show live data */
    }
    return { status: "ok", data, asOf, stale: false };
  } catch (err) {
    try {
      const raw = localStorage.getItem(OVERVIEW_CACHE_KEY);
      if (raw) {
        const cached = JSON.parse(raw) as { at: string; data: OverviewResponse };
        return { status: "ok", data: cached.data, asOf: new Date(cached.at), stale: true };
      }
    } catch {
      /* fall through */
    }
    return { status: "error", message: err instanceof Error ? err.message : "Failed to load status." };
  }
}

// ---------------------------------------------------------------------------
// SESSION-LIB — the on-demand session library
// ---------------------------------------------------------------------------

export type FetchLibraryResult =
  | { status: "ok"; data: LibraryResponse }
  | { status: "error"; message: string };

export async function fetchLibrary(): Promise<FetchLibraryResult> {
  try {
    const res = await apiFetch("/api/health/library");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return { status: "ok", data: (await res.json()) as LibraryResponse };
  } catch (err) {
    return { status: "error", message: err instanceof Error ? err.message : "Failed to load sessions." };
  }
}

export type FetchRowCircuitResult =
  | { status: "ok"; data: RcPrescriptionResponse }
  | { status: "error"; message: string };

/** ROW-CIRCUIT: today's prescription for `rounds` rounds, computed by the
 * Lambda from the last logged session. */
export async function fetchRowCircuit(
  rounds: number | null, kind: "circuit" | "ladder" | "ride" | "run" = "circuit",
  /** LADDER-UNITS, ride and run only: a unit, or whatever he used last. */
  unit: RcUnit | "last" = "last", start: number | null = null,
): Promise<FetchRowCircuitResult> {
  try {
    // No `rounds` = the kind's own default (4 for the circuit, 6 for the ladder).
    const q = new URLSearchParams({ kind });
    if (rounds != null) q.set("rounds", String(rounds));
    if (kind === "ride" || kind === "run") {
      q.set("unit", unit);
      if (start != null) q.set("start", String(start));
    }
    const res = await apiFetch(`/api/health/row-circuit?${q.toString()}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return { status: "ok", data: (await res.json()) as RcPrescriptionResponse };
  } catch (err) {
    return { status: "error", message: err instanceof Error ? err.message : "Failed to load the row circuit." };
  }
}

export type FetchStrengthNextResult =
  | { status: "ok"; session_type: string; after: string | null }
  | { status: "error"; message: string };

/** QUICK-START: the next strength session in the A → B → C rotation, after the
 * last one logged. An unreadable history is an error, never "A". */
export async function fetchStrengthNext(): Promise<FetchStrengthNextResult> {
  try {
    const res = await apiFetch("/api/health/strength-next");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const j = (await res.json()) as { available: boolean; reason?: string;
                                      session_type?: string; after?: string | null };
    if (!j.available || !j.session_type) return { status: "error", message: j.reason ?? "unavailable" };
    return { status: "ok", session_type: j.session_type, after: j.after ?? null };
  } catch (err) {
    return { status: "error", message: err instanceof Error ? err.message : "Failed to load." };
  }
}

/** WEEK-PROGRAM: this week's plan. Null only when the server doesn't have it
 * yet (404). A failed read says so: a missing card reads as "nothing today". */
export async function fetchWeekProgram(): Promise<WeekProgram | null> {
  try {
    const res = await apiFetch("/api/health/week-program");
    if (res.status === 404) return null;
    const j = res.ok ? ((await res.json()) as WeekProgram) : null;
    if (typeof j?.available === "boolean" && (!j.available || Array.isArray(j.days))) return j;
  } catch { /* said below */ }
  return { available: false, reason: "Couldn't load your plan. You can still start any session." };
}

/** STATUS-RINGS: what was done in each part of the last 7 days. Null only when
 * the server doesn't have it yet (404). */
export async function fetchDayParts(): Promise<DayPartsResponse | null> {
  try {
    const res = await apiFetch("/api/health/day-parts");
    if (res.status === 404) return null;
    const j = res.ok ? ((await res.json()) as DayPartsResponse) : null;
    if (typeof j?.available === "boolean" && (!j.available || Array.isArray(j.days))) return j;
  } catch { /* said below */ }
  return { available: false, reason: "Couldn't read your last 7 days." };
}

/** RECOMMEND (artemis knowledge/recommend.py): which Start button to
 * highlight. `available: false` = highlight nothing — never a guess. */
export interface Recommendation {
  available: boolean;
  // SESSION-OPEN 3a (2026-11-10): "bodyweight" when no lift in 48 h and the
  // room can't hold the next strength session but lists Bodyweight.
  primary?: "row" | "row_circuit" | "ride" | "run" | "strength" | "bodyweight" | "yoga" | "recovery";
  label?: string;
  strength?: string | null;
  reason?: string;
  more?: string[];
}

export async function fetchRecommend(): Promise<Recommendation> {
  try {
    const res = await apiFetch("/api/health/recommend");
    if (!res.ok) return { available: false, reason: `HTTP ${res.status}` };
    return (await res.json()) as Recommendation;
  } catch (err) {
    return { available: false, reason: err instanceof Error ? err.message : "unavailable" };
  }
}

export type PostMakeupResult =
  | { status: "ok"; plan_id: number }
  | { status: "error"; message: string };

/** MAKEUP-2: swap the missed session onto today's rest day. The server checks
 * everything again; a 409 carries the reason, shown as-is. */
export async function postMakeup(missed_plan_id: number, rest_plan_id: number): Promise<PostMakeupResult> {
  try {
    const res = await apiFetch("/api/health/makeup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ missed_plan_id, rest_plan_id }),
    });
    const j = (await res.json().catch(() => null)) as
      { plan_id?: number; detail?: { reason?: string } } | null;
    if (!res.ok) return { status: "error", message: j?.detail?.reason ?? `HTTP ${res.status}` };
    return { status: "ok", plan_id: j?.plan_id ?? rest_plan_id };
  } catch (err) {
    return { status: "error", message: err instanceof Error ? err.message : "Makeup failed." };
  }
}

// ── PREP-1: shopping list + pantry ──────────────────────────────────────────
//
// Each of these follows the pattern above exactly: a discriminated result, no
// throwing past the boundary, and a 404 distinguished from a failure. A 404 on
// /api/prep/stay means the box has not proposed a stay yet, which is a STATE and
// not an error — rendering it as "failed to load" would send Ryan looking for a
// fault that isn't there.

export type FetchShoppingResult =
  | { status: "ok"; data: ShoppingResponse }
  | { status: "no_stay"; message: string }
  | { status: "error"; message: string };

export async function fetchShopping(stayId?: number): Promise<FetchShoppingResult> {
  try {
    const q = stayId ? `?stay_id=${stayId}` : "";
    const res = await apiFetch(`/api/prep/shopping${q}`);
    if (res.status === 404) {
      const body = (await res.json().catch(() => null)) as
        { detail?: { message?: string } } | null;
      return {
        status: "no_stay",
        message: body?.detail?.message ?? "No stay has been proposed yet.",
      };
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return { status: "ok", data: (await res.json()) as ShoppingResponse };
  } catch (err) {
    return {
      status: "error",
      message: err instanceof Error ? err.message : "Failed to load the list.",
    };
  }
}

export type FetchPantryResult =
  | { status: "ok"; data: PantryResponse }
  | { status: "error"; message: string };

export async function fetchPantry(): Promise<FetchPantryResult> {
  try {
    const res = await apiFetch("/api/prep/pantry");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return { status: "ok", data: (await res.json()) as PantryResponse };
  } catch (err) {
    return {
      status: "error",
      message: err instanceof Error ? err.message : "Failed to load the pantry.",
    };
  }
}

export type FetchMacrosResult =
  | { status: "ok"; data: MacrosResponse }
  | { status: "no_stay"; message: string }
  | { status: "error"; message: string };

export async function fetchPrepMacros(stayId?: number): Promise<FetchMacrosResult> {
  try {
    const q = stayId ? `?stay_id=${stayId}` : "";
    const res = await apiFetch(`/api/prep/macros${q}`);
    if (res.status === 404) return { status: "no_stay", message: "No stay yet." };
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return { status: "ok", data: (await res.json()) as MacrosResponse };
  } catch (err) {
    return {
      status: "error",
      message: err instanceof Error ? err.message : "Failed to load macros.",
    };
  }
}

export type PostCountResult =
  | { status: "ok"; on_hand_base: number }
  | { status: "refused"; message: string }
  | { status: "error"; message: string };

/** Record one pantry count.
 *
 * `refused` is its own outcome, not an error: the server rejects a PACKAGE count
 * for an ingredient with no package size rather than storing the raw number as
 * though it were grams. The screen shows the reason and offers base units. */
export async function postPantryCount(
  ingredient_id: string,
  body: { packages: number } | { base: number },
): Promise<PostCountResult> {
  try {
    const res = await apiFetch("/api/prep/pantry", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ingredient_id, ...body }),
    });
    const j = (await res.json().catch(() => null)) as
      { on_hand_base?: number; detail?: { message?: string; error?: string } } | null;
    if (res.status === 400) {
      return { status: "refused", message: j?.detail?.message ?? "Refused." };
    }
    if (!res.ok) return { status: "error", message: j?.detail?.message ?? `HTTP ${res.status}` };
    return { status: "ok", on_hand_base: j?.on_hand_base ?? 0 };
  } catch (err) {
    return {
      status: "error",
      message: err instanceof Error ? err.message : "Count failed.",
    };
  }
}

// ── PREP-2: the prep board ──────────────────────────────────────────────────
//
// The board and the event log are DIFFERENT kinds of call, and they fail
// differently on purpose. A failed board read means no session; a failed EVENT
// write means one line of future calibration data is lost, which must never
// interrupt a session in progress. So the event poster swallows its errors and the
// board reader does not.

export type FetchBoardResult =
  | { status: "ok"; data: PrepBoardResponse }
  | { status: "no_stay"; message: string }
  | { status: "error"; message: string };

export async function fetchPrepBoard(stayId?: number): Promise<FetchBoardResult> {
  try {
    const q = stayId ? `?stay_id=${stayId}` : "";
    const res = await apiFetch(`/api/prep/board${q}`);
    if (res.status === 404) return { status: "no_stay", message: "No stay yet." };
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return { status: "ok", data: (await res.json()) as PrepBoardResponse };
  } catch (err) {
    return {
      status: "error",
      message: err instanceof Error ? err.message : "Failed to load the board.",
    };
  }
}

export type FetchStepsResult =
  | { status: "ok"; data: PrepStepsResponse }
  | { status: "error"; message: string };

export async function fetchPrepSteps(): Promise<FetchStepsResult> {
  try {
    const res = await apiFetch("/api/prep/steps");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return { status: "ok", data: (await res.json()) as PrepStepsResponse };
  } catch (err) {
    return {
      status: "error",
      message: err instanceof Error ? err.message : "Failed to load steps.",
    };
  }
}

export type PutStepsResult =
  | { status: "ok"; steps: number }
  | { status: "refused"; message: string }
  | { status: "error"; message: string };

/** Replace one recipe's steps. `refused` is its own outcome: the server rejects an
 * oven step with no temperature, a duplicate step number and an unknown resource
 * with a message, and the editor shows it rather than a generic failure. */
export async function putPrepSteps(
  recipe_id: string,
  steps: PrepStepPayload[],
): Promise<PutStepsResult> {
  try {
    const res = await apiFetch("/api/prep/steps", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ recipe_id, steps }),
    });
    const j = (await res.json().catch(() => null)) as
      { steps?: number; detail?: { message?: string } } | null;
    if (res.status === 400) {
      return { status: "refused", message: j?.detail?.message ?? "Refused." };
    }
    if (!res.ok) return { status: "error", message: j?.detail?.message ?? `HTTP ${res.status}` };
    return { status: "ok", steps: j?.steps ?? steps.length };
  } catch (err) {
    return {
      status: "error",
      message: err instanceof Error ? err.message : "Save failed.",
    };
  }
}

export type PostSessionResult =
  | { status: "ok"; session_id: number }
  | { status: "error"; message: string };

export async function postPrepSession(body: {
  stay_id: number | null;
  session_date: string;
  status: string;
  schedule_json?: unknown;
  shortcuts: string[];
  planned_min?: number;
  hands_on_min?: number;
}): Promise<PostSessionResult> {
  try {
    const res = await apiFetch("/api/prep/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const j = (await res.json().catch(() => null)) as { session_id?: number } | null;
    if (!res.ok || j?.session_id == null) {
      return { status: "error", message: `HTTP ${res.status}` };
    }
    return { status: "ok", session_id: j.session_id };
  } catch (err) {
    return {
      status: "error",
      message: err instanceof Error ? err.message : "Could not record the session.",
    };
  }
}

export async function setPrepSessionStatus(
  sessionId: number, status: string,
): Promise<void> {
  try {
    await apiFetch(`/api/prep/session/${sessionId}/status?status=${status}`,
                   { method: "POST" });
  } catch {
    /* The session is running on this device regardless. Losing the server's copy
       of "it finished" costs a row, not the cook. */
  }
}

/** Log one start / done / extend / skip. DELIBERATELY SILENT ON FAILURE.
 *
 * These rows are future calibration data and nothing reads them yet. A dropped
 * connection mid-session must not produce an error banner over a board he is
 * cooking from — the cost of losing one is one data point. */
export async function postPrepEvent(body: {
  session_id: number;
  task_key: string;
  task_name?: string;
  resource?: string;
  kind: "start" | "done" | "extend" | "skip";
  planned_min?: number;
  actual_min?: number;
}): Promise<void> {
  if (!body.session_id) return;
  try {
    await apiFetch("/api/prep/event", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    /* see above */
  }
}
