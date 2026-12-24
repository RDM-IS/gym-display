import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import SessionList from "../src/components/SessionList";
import { back, backTo, buildTimeline, initialState, saveRecord, skip, type RcPrescription } from "../src/lib/row-circuit";
import { DEFAULT_SPRINTS, sprintPrescription } from "../src/lib/sprints";

afterEach(cleanup);

describe("the session list", () => {
  it("has one marker and marks one row", () => {
    render(<SessionList index={1} rows={[
      { label: "Warm up", dur: "5:00", kind: "warmup", section: { title: "Round 1", kind: "circuit" } },
      { label: "Sprint", dur: "2:00", kind: "exercise" }, { label: "Record", dur: null, kind: "exercise" }]} />);
    expect(screen.getAllByTestId("jmap-marker")).toHaveLength(1);
    expect(document.querySelectorAll("[aria-current='step']")).toHaveLength(1);
    expect(document.querySelector("[aria-current='step']")!.textContent).toContain("Sprint");
  });
});

describe("Prev on the rower", () => {
  const rx: RcPrescription = sprintPrescription(DEFAULT_SPRINTS);
  const items = buildTimeline(rx, "repeat", "easy");
  it("starts the step before again and drops what came after it", () => {
    let s = initialState(1000);
    expect(backTo(items, s)).toBeNull();
    s = skip(items, s, 2000).state;
    s = skip(items, s, 3000).state;
    const r = back(items, s, 9000);
    expect(r.state.index).toBe(1);
    expect(r.state.windows).toHaveLength(2);
    expect(r.state.windows[1]).toEqual({ start: 9000, end: null, activeMs: 0 });
    expect(r.events).toEqual([{ type: "start", index: 1 }]);
  });
  it("never goes back past a saved card: that round is already logged", () => {
    const two = [{ ...items[2], round: 1 }, { ...items[2], kind: "record" as const, sec: null, round: 1 }, { ...items[2], round: 2 }];
    let s = skip(two, initialState(0), 1).state;
    expect(backTo(two, s)).toBeNull();
    s = saveRecord(two, s, 2).state;
    expect(backTo(two, s)).toBeNull();
  });
});
