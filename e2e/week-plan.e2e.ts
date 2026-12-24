import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

// WEEK-PROGRAM on the iPad. The week and the library are artemis's own output
// with synthetic dates.
const F = JSON.parse(readFileSync("e2e/fixtures/week-plan.json", "utf8"));

async function open(page: Page) {
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/week-program")) return route.fulfill({ json: F.week });
    if (path.endsWith("/library")) return route.fulfill({ json: F.library });
    if (path.endsWith("/strength-next")) return route.fulfill({ json: { available: true, session_type: "strength_fb_c", after: null } });
    if (path.endsWith("/recommend")) return route.fulfill({ json: { available: false, reason: "test" } });
    if (path.endsWith("/log")) return route.fulfill({ json: { plan_id: null, inserted: 1, rows: [] } });
    if (path.endsWith("/last_logged")) return route.fulfill({ json: { by_exercise: {} } });
    if (path.endsWith("/sessions")) return route.fulfill({ json: { days: [] } });
    if (path.endsWith("/status")) return route.fulfill({ json: { today: "2038-01-14", today_summary: null } });
    return route.fulfill({ status: 404, json: {} });
  });
  await page.goto("/library");
  await expect(page.getByTestId("week-plan")).toBeVisible();
}
const shot = (page: Page, n: string) =>
  page.screenshot({ path: `e2e/screenshots/${test.info().project.name}-week-plan-${n}.png` });
const noSideScroll = async (page: Page) => expect(await page.evaluate(() => {
  const s = document.querySelector(".screen")!;
  return s.scrollWidth - s.clientWidth;
})).toBeLessThanOrEqual(0);

test("today's plan, the week, and the post-drive flow", async ({ page }) => {
  await open(page);
  await shot(page, "1-today");
  await page.getByTestId("wp-toggle").tap();
  await expect(page.getByText("Before you leave for Brown Deer")).toBeVisible();
  await noSideScroll(page);
  await shot(page, "2-week");
  await page.getByRole("button", { name: "Start Post-drive yoga" }).first().tap();
  await expect(page.getByText("Post-drive yoga").first()).toBeVisible();
  await shot(page, "3-post-drive");
});

test("the combined mobility and core session opens", async ({ page }) => {
  await open(page);
  await expect(page.getByTestId("wheel").getByRole("button")).toHaveText([/Cardio/, /Strength/, /Mobility/, /Yoga/, /Core/]);
  await page.getByRole("button", { name: "Start Mobility + core" }).first().tap();
  await expect(page.getByText(/Mobility — 1 round/)).toBeVisible();
  await expect(page.getByText(/Core — 2 rounds/)).toBeVisible();
});

test("sprints: both paces and times, then the rower screen", async ({ page }) => {
  await open(page);
  const wheel = page.getByTestId("wheel");
  await wheel.getByRole("button", { name: "Cardio" }).tap();
  await page.waitForTimeout(250);   // the circles fade in
  await shot(page, "8-wheel-cardio");
  await wheel.getByRole("button", { name: "Row", exact: true }).tap();
  await page.waitForTimeout(250);
  await shot(page, "9-wheel-row");
  // Every circle is on screen and big enough for a thumb.
  for (const b of await wheel.getByRole("button").all()) {
    const r = (await b.boundingBox())!;
    expect(Math.min(r.width, r.height)).toBeGreaterThanOrEqual(80);
    expect(r.x).toBeGreaterThanOrEqual(0);
    expect(r.x + r.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  }
  await wheel.getByRole("button", { name: "Sprint" }).tap();
  await expect(page.getByTestId("sprints-ready")).toBeVisible();
  await noSideScroll(page);
  await shot(page, "4-sprints");
  await page.getByTestId("sprints-short").tap();
  await expect(page.getByTestId("sprints-total")).toContainText("45:00");
  await page.getByTestId("sprints-start").tap();
  await page.getByTestId("rc-skip").tap();
  await expect(page.getByTestId("rc-name")).toHaveText("Warm up");
  await page.getByTestId("rc-skip").tap();
  await expect(page.getByTestId("rc-name")).toHaveText("Sprint at 32");
  await shot(page, "5-sprinting");
});

test("steady goes straight to the timer", async ({ page }) => {
  await open(page);
  await page.getByTestId("wheel").getByRole("button", { name: "Cardio" }).tap();
  await page.getByTestId("wheel").getByRole("button", { name: /Treadmill/ }).tap();
  await shot(page, "6-steady");
  await page.getByTestId("steady-start").tap();
  await expect(page.getByTestId("glance-time")).toBeVisible();
  await shot(page, "7-steady-running");
});
