import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import TestBanner from "../src/components/TestBanner";

afterEach(cleanup);

describe("TestBanner", () => {
  it("shows on a preview address", () => {
    render(<TestBanner hostname="test.gym-display.pages.dev" />);
    expect(screen.getByTestId("test-banner").textContent).toContain("Test app");
  });
  it.each(["gym.rdm.is", "gym-display.pages.dev", "localhost"])("never on %s", (h) => {
    render(<TestBanner hostname={h} />);
    expect(screen.queryByTestId("test-banner")).toBeNull();
  });
});
