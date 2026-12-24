import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

// FULLBODY-ABC on the iPad: launch from Sessions, the minimum rest, the logger
// and End workout. The library is artemis's own output for a synthetic date;
// history values are synthetic.
const LIB = JSON.parse(readFileSync("e2e/fixtures/library-fb.json", "utf8"));

async function mockApi(page: Page, posts: unknown[]) {
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/library")) return route.fulfill({ json: LIB });
    if (path.endsWith("/strength-next")) {
      return route.fulfill({ json: { available: true, session_type: "strength_fb_a", after: null } });
    }
    if (path.endsWith("/recommend")) return route.fulfill({ json: { available: false, reason: "test" } });
    if (path.endsWith("/last_logged")) {
      return route.fulfill({ json: { by_exercise: { "Smith squat": { exercise: "Smith squat", plan_date: "2031-01-01",
        weight_lbs: 65, reps_done: 12, rpe_actual: 7, duration_sec: null, distance_m: null, hr_avg: null, hr_peak: null,
        sets: [] } } } });
    }
    if (path.endsWith("/log")) {
      posts.push(route.request().postDataJSON());
      return route.fulfill({ json: { plan_id: null, inserted: 1, rows: [] } });
    }
    if (path.endsWith("/sessions")) return route.fulfill({ json: { days: [] } });
    if (path.endsWith("/status")) {
      return route.fulfill({ json: { today: "2031-01-06", today_summary: null, day_strip: [], banner: null } });
    }
    return route.fulfill({ status: 404, json: {} });
  });
}

const shot = (page: Page, name: string) =>
  page.screenshot({ path: `e2e/screenshots/${test.info().project.name}-full-body-${name}.png` });

/** Nothing a thumb needs may be cut off by the bottom of the screen. */
async function onScreen(page: Page, testid: string) {
  const box = (await page.getByTestId(testid).boundingBox())!;
  const view = page.viewportSize()!;
  expect(box.y, testid).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height, `${testid} bottom`).toBeLessThanOrEqual(view.height + 1);
}

test("Full Body A, start to finish", async ({ page }) => {
  const posts: { log_type: string; adhoc_session_type?: string }[] = [];
  await page.clock.install({ time: new Date("2031-01-06T06:00:00") });
  await mockApi(page, posts);
  await page.goto("/library");
  await page.getByTestId("library-list").tap();
  await expect(page.getByTestId("quick-strength_fb_a")).toContainText("next");
  await expect(page.getByTestId("quick-strength_full")).toContainText("Circuit A");
  await shot(page, "1-sessions");
  await page.getByTestId("quick-strength_fb_a").tap();

  await expect(page.getByRole("button", { name: "Use DB goblet squat instead of Smith squat" })).toBeVisible();
  await shot(page, "2-setup");
  await page.getByRole("button", { name: "Start Workout" }).tap();
  await page.getByRole("button", { name: "Skip to next" }).tap();             // warm-up
  await expect(page.getByTestId("tile-last")).toContainText("65");
  await shot(page, "3-set");
  await page.getByRole("button", { name: "Set done" }).tap();

  await expect(page.getByTestId("rest-label")).toHaveText("Muscle recovering");
  await onScreen(page, "start-early");
  // The Log button is on screen without scrolling.
  const save = (await page.locator(".log-save").boundingBox())!;
  const bar = (await page.getByTestId("workout-actions").boundingBox())!;
  expect(save.y + save.height).toBeLessThanOrEqual(bar.y + 1);
  // The effort numbers (how many more) are readable, and so is the one he picks (prep.css used
  // to restyle every chip in the app).
  const rpe = page.locator(".rpe-chip", { hasText: /^2$/ });
  await rpe.tap();
  const look = await rpe.evaluate((e) => {
    const c = getComputedStyle(e);
    return { size: parseFloat(c.fontSize), bg: c.backgroundColor };
  });
  expect(look.size).toBeGreaterThanOrEqual(20);
  expect(look.bg).toBe("rgb(184, 161, 217)");
  await shot(page, "4-recovering");
  await page.getByRole("button", { name: /Log Smith squat set 1/ }).tap();
  await expect.poll(() => posts.length).toBe(1);
  expect(posts[0].adhoc_session_type).toBe("strength_fb_a");
  await expect(page.getByTestId("start-next-set")).toHaveCount(0);

  await page.clock.runFor(91_000);
  await expect(page.getByTestId("rest-label")).toHaveText("Ready when you can say a full sentence");
  await onScreen(page, "start-next-set");
  await shot(page, "5-ready");
  await page.getByTestId("start-next-set").tap();
  await expect(page.locator(".glance-name")).toHaveText("1-arm DB row");
  await page.getByRole("button", { name: "Skip to next" }).tap();
  await expect(page.getByTestId("set-skipped")).toBeVisible();
  await shot(page, "6-skipped");

  await page.getByRole("button", { name: "More controls" }).tap();
  await page.getByRole("button", { name: "End workout" }).tap();
  await expect(page.getByText(/17 sets not logged/)).toBeVisible();
  await shot(page, "7-end");
  await page.getByRole("button", { name: "End workout" }).tap();
  await expect(page.getByTestId("wheel")).toBeVisible();
  expect(posts.map((p) => p.log_type)).toEqual(["strength_set", "session_summary"]);
});
