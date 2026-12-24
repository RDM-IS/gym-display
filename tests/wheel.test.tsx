import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import Wheel from "../src/components/Wheel";
import { buildMenu, spot, type MenuNode } from "../src/lib/menu";
import type { LibraryLocation } from "../src/lib/types";

afterEach(cleanup);
const room = (...types: string[]) => ({ key: "office", display: "office gym",
  sessions: types.map((t) => ({ session_type: t, est_duration_min: 20 })) }) as unknown as LibraryLocation;
const ALL = room("strength_fb_a", "strength_fb_b", "strength_fb_c", "strength_full", "strength_bw",
  "mobility", "mobility_core", "yoga_strength", "recovery_flow", "post_drive_yoga", "core");
const names = (n: MenuNode) => n.children!.map((c) => c.label);
const tap = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));

describe("the tree", () => {
  it("is Ryan's sketch", () => {
    const m = buildMenu(ALL, null);
    expect(names(m)).toEqual(["Cardio", "Strength", "Mobility", "Yoga", "Core"]);
    const cardio = m.children![0];
    expect(names(cardio)).toEqual(["Bike", "Row", "Run", "Treadmill"]);
    expect(names(cardio.children![1])).toEqual(["Sprint", "Ladder", "Floor", "Steady"]);
  });
  it("leaves out what the room can't hold, and starts a lone option directly", () => {
    const m = buildMenu(room("strength_bw", "core"), null);
    expect(names(m)).toEqual(["Cardio", "Strength", "Core"]);
    expect(m.children![1]).toMatchObject({ label: "Strength", go: { session_type: "strength_bw" } });
  });
  it("marks the next Full Body", () => {
    const s = buildMenu(ALL, "strength_fb_b").children![1].children!;
    expect(s.filter((c) => c.next).map((c) => c.label)).toEqual(["Full Body B"]);
  });
  it("sits the first choice at the top and goes clockwise", () => {
    expect(spot(0, 4).y).toBeLessThan(0.2);
    expect(spot(1, 4).x).toBeGreaterThan(0.8);
  });
});

describe("the wheel", () => {
  it("three taps to a sprint, and the middle goes back", () => {
    const onGo = vi.fn();
    render(<Wheel root={buildMenu(ALL, null)} onGo={onGo} />);
    tap("Cardio"); tap("Row");
    expect(onGo).not.toHaveBeenCalled();
    tap("Back to Cardio");
    expect(screen.getByRole("button", { name: "Bike" })).toBeDefined();
    tap("Row"); tap("Sprint");
    expect(onGo).toHaveBeenCalledWith({ type: "open", screen: "sprints" });
  });
  it("a room change that removes where he is goes back to what still exists", () => {
    const { rerender } = render(<Wheel root={buildMenu(ALL, null)} onGo={() => {}} />);
    tap("Yoga");
    rerender(<Wheel root={buildMenu(room("core"), null)} onGo={() => {}} />);
    expect(screen.getByRole("button", { name: "Cardio" })).toBeDefined();
  });
});
