import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import StatusRings from "../src/components/StatusRings";
import { fillOf, weekRings, type DayPartsResponse } from "../src/lib/rings";

afterEach(cleanup);
const day = (date: string, m: boolean | null, e: boolean | null) => ({ date, parts: {
  morning: m == null ? [] : [{ name: "Row sprints", done: m }], afternoon: [], evening: e == null ? [] : [{ name: "Full Body A", done: e }] } });
const P: DayPartsResponse = { available: true, days: [day("2031-01-06", true, true), day("2031-01-07", false, null), day("2031-01-08", null, null)] };
const GOALS = { weight: { section: { ok: true }, days_7d: 5 }, nutrition: { section: { ok: false, reason: "x" }, days_logged: 0 } } as never;

describe("rings", () => {
  it("empty, half, full", () => {
    expect(fillOf([])).toBe("empty");
    expect(fillOf([{ name: "a", done: false }])).toBe("half");
    expect(fillOf([{ name: "a", done: false }, { name: "b", done: true }])).toBe("full");
  });
  it("counts days, and an unreadable one is unknown, not zero", () => {
    expect(weekRings(P, GOALS).map((r) => r.days)).toEqual([1, 5, null]);
    expect(weekRings({ available: false, reason: "x" }, GOALS)[0].days).toBeNull();
    render(<StatusRings parts={P} goals={GOALS} today="2031-01-08" />);
    expect(screen.getByTestId("ring-nutrition").textContent).toContain("Couldn't read");
  });
  it("a tapped day says what it was", () => {
    render(<StatusRings parts={P} goals={GOALS} today="2031-01-08" />);
    fireEvent.click(screen.getByTestId("ring-day-2031-01-06"));
    expect(screen.getByTestId("rings-note").textContent).toBe("Mon Morning: Row sprints · Evening: Full Body A");
    fireEvent.click(screen.getByTestId("ring-day-2031-01-07"));
    expect(screen.getByTestId("rings-note").textContent).toContain("not finished");
  });
});
