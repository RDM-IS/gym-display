// LADDER-UNITS (Ryan, 2026-12-24): what a ladder climbs. Strokes a minute on the
// rower, watts on the bike, minutes per mile on the treadmill, or heart rate on
// either. Pace is carried as SECONDS PER MILE: a smaller number is faster.
export type RcUnit = "spm" | "bpm" | "watts" | "pace";

const mmss = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.round(sec) % 60).padStart(2, "0")}`;

export const mph = (secPerMile: number) => (3600 / secPerMile).toFixed(1);

/** Just the number: "115", "11:45". */
export const valueNum = (v: number, unit: RcUnit) => (unit === "pace" ? mmss(v) : String(v));
export const UNIT_LABEL: Record<RcUnit, string> = { spm: "spm", bpm: "bpm", watts: "watts", pace: "/mi" };
/** "115 bpm", "120 watts", "11:45/mi", and a bare stroke rate. */
export const valueText = (v: number, unit: RcUnit) =>
  unit === "spm" ? String(v) : `${valueNum(v, unit)}${unit === "pace" ? "" : " "}${UNIT_LABEL[unit]}`;
/** The same, to be spoken; the treadmill's own setting goes with a pace. */
export const valueSay = (v: number, unit: RcUnit) => {
  if (unit !== "pace") return valueText(v, unit);
  const m = Math.floor(v / 60), s = v % 60;
  return `${m}${s ? ` ${s}` : ""} a mile, ${mph(v)} miles an hour`;
};
export const CARD_LABEL: Record<RcUnit, string> = { spm: "Pace", bpm: "Heart rate", watts: "Power", pace: "Pace" };
export const UNIT_NAME: Record<RcUnit, string> = { spm: "Strokes", bpm: "Heart rate", watts: "Watts", pace: "Minutes per mile" };

/** Typing in what he held: the step, and the legal range on the server. Pace
 * steps down, so "+" is always harder. */
export const HELD: Record<RcUnit, { step: number; min: number; max: number }> = {
  spm: { step: 1, min: 10, max: 60 }, bpm: { step: 1, min: 60, max: 220 },
  watts: { step: 5, min: 0, max: 1500 }, pace: { step: -5, min: 180, max: 3600 },
};

export const METERS_PER_MILE = 1609.344;
