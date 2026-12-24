import { readFileSync } from "node:fs";
import { expect, type Page } from "@playwright/test";

// WEEK-PROGRAM on the iPad. The week and the library are artemis's own output
// with synthetic dates.
export const F = JSON.parse(readFileSync("e2e/fixtures/week-plan.json", "utf8"));

export async function openLibrary(page: Page) {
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
