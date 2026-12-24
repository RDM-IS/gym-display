import { expect, test, type Page } from "@playwright/test";
import { F, openLibrary } from "./library-page";

// TODAYS-TARGET and LADDER-UNITS on the iPad. Synthetic weights: 300 lb
// dumbbells do not exist, so nothing here can be a real set.
const heavy = structuredClone(F);
for (const l of heavy.library.locations) for (const s of l.sessions) {
  if (s.blocks.load_config?.dumbbell) s.blocks.load_config.dumbbell = { ...s.blocks.load_config.dumbbell, min: 300, max: 400 };
}
const set = (weight_lbs: number, reps_done: number, rpe_actual: number) => ({ weight_lbs, reps_done, rpe_actual });
const did = (exercise: string) => ({ exercise, plan_date: "2038-01-11", ...set(320, 12, 8), sets: [set(320, 12, 8), set(320, 12, 8)] });

async function open(page: Page) {
  await openLibrary(page);
  await page.route("**/api/health/library", (r) => r.fulfill({ json: heavy.library }));
  await page.route("**/api/health/last_logged**", (r) => r.fulfill({ json: { by_exercise:
    { "DB step-up": did("DB step-up"), "Incline DB press": did("Incline DB press") } } }));
  await page.route("**/api/health/row-circuit**", (r) => r.fulfill({ json: r.request().url().includes("kind=run") ? F.run : F.ride }));
  await page.goto("/library");
}
const wheel = async (page: Page, ...path: (string | RegExp)[]) => {
  for (const name of path) await page.getByTestId("wheel").getByRole("button", { name }).tap();
};
const shot = (page: Page, n: string) => page.screenshot({ path: `e2e/screenshots/${test.info().project.name}-target-${n}.png` });
const inside = async (page: Page) => {
  const spill = await page.locator(".workout-pane").first().evaluate((pane) => {
    const p = pane.getBoundingClientRect();
    return [...pane.querySelectorAll("*")].filter((e) => !(e instanceof SVGElement) && e.children.length === 0 && e.textContent!.trim())
      .filter((e) => { const r = e.getBoundingClientRect();
        return r.height > 0 && (r.top < p.top - 1 || r.bottom > p.bottom + 1 || r.left < p.left - 1 || r.right > p.right + 1); })
      .map((e) => e.textContent);
  });
  expect(spill, "cut off").toEqual([]);
};

test("Full Body C: weights on Setup, on the set, and in the log card", async ({ page }) => {
  await open(page);
  await wheel(page, "Strength", /Full Body C/);
  await expect(page.getByTestId("setup-order")).toContainText("DB step-up: 325 lb");
  await shot(page, "setup");
  await page.getByRole("button", { name: "Start Workout" }).tap();
  for (let i = 0; i < 2; i++) await page.getByRole("button", { name: "Skip to next" }).tap();
  await expect(page.getByTestId("tile-last")).toContainText("325");
  await page.waitForTimeout(400);
  await shot(page, "set");
  await inside(page);
  await page.getByRole("button", { name: "Set done" }).tap();
  await expect(page.getByRole("button", { name: "2 left", exact: true })).toBeVisible();
  await page.waitForTimeout(400);
  await shot(page, "log");
  await page.getByRole("button", { name: "4 or more left" }).tap();
  await page.getByRole("button", { name: /^Log DB step-up set 1/ }).tap();
  await expect(page.getByTestId("coach-word")).toBeVisible();
  await shot(page, "word");
});

for (const kind of ["ride", "run"] as const) {
  test(`${kind} ladder: its own unit, start to finish`, async ({ page }) => {
    await open(page);
    await page.goto(`/${kind}`);
    await expect(page.getByTestId("rc-ready")).toBeVisible();
    await shot(page, `${kind}-ready`);
    await page.getByTestId("rc-start").tap();
    await page.getByRole("button", { name: "Skip to next" }).tap();
    await expect(page.getByTestId("rc-spm")).toContainText(kind === "ride" ? "100" : "12:00");
    await page.waitForTimeout(400);
    await shot(page, `${kind}-run`);
    await inside(page);
    await page.getByTestId("session-end").tap();
    await expect(page.getByTestId("rc-final")).toBeVisible();
    await shot(page, `${kind}-final`);
  });
}
