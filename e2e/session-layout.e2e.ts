import { expect, test, type Page } from "@playwright/test";
import { openLibrary } from "./library-page";

// ONE-SESSION-LAYOUT (Ryan, 2026-12-23): the same frame for every session. List
// left, stage right, buttons across the bottom, nothing cut off -- on the iPad
// and in the short laptop window his mobility screenshot came from.
test.use({ contextOptions: { reducedMotion: "no-preference" } });
const SHORT = { width: 1288, height: 612 };

/** Screens with a form on the stage may scroll; everything else must fit. */
const FORMS = /rest|end/;

const start = (page: Page) => page.getByRole("button", { name: /^Start( Workout)?$/ }).first().tap();
const wheel = async (page: Page, ...path: (string | RegExp)[]) => {
  for (const name of path) await page.getByTestId("wheel").getByRole("button", { name }).tap();
};
const skipTo = async (page: Page, n: number) => {
  for (let i = 0; i < n; i++) await page.getByRole("button", { name: "Skip to next" }).tap();
};

const SESSIONS: { name: string; go: (p: Page) => Promise<void> }[] = [
  { name: "mobility", go: async (p) => { await wheel(p, /^Mobility/, /^Mobility \d/); await start(p); } },
  { name: "core-hold", go: async (p) => { await wheel(p, /^Core/); await start(p); await skipTo(p, 4); } },
  { name: "strength", go: async (p) => { await wheel(p, "Strength", /Full Body A/); await start(p); await skipTo(p, 2); } },
  { name: "strength-figure", go: async (p) => { await wheel(p, "Strength", /Bodyweight/); await start(p); await skipTo(p, 4); } },
  { name: "yoga", go: async (p) => { await wheel(p, /^Yoga/, /Recovery/); await start(p); await skipTo(p, 5); } },
  { name: "sprints", go: async (p) => { await wheel(p, "Cardio", "Row", "Sprint"); await p.getByTestId("sprints-start").tap(); await skipTo(p, 2); } },
  { name: "mobility-rest", go: async (p) => { await wheel(p, /^Mobility/, /^Mobility \d/); await start(p); await p.getByRole("button", { name: "Set done" }).tap(); } },
  { name: "strength-rest", go: async (p) => { await wheel(p, "Strength", /Full Body A/); await start(p); await skipTo(p, 2); await p.getByRole("button", { name: "Set done" }).tap(); } },
  { name: "sprints-end", go: async (p) => { await wheel(p, "Cardio", "Row", "Sprint"); await p.getByTestId("sprints-start").tap(); await skipTo(p, 5); await p.getByTestId("session-end").tap(); } },
  { name: "circuit-warmup", go: async (p) => { await wheel(p, "Strength", /Circuit/); await start(p); await skipTo(p, 2); } },
  { name: "swap", go: async (p) => { await wheel(p, /^Core/); await start(p); await skipTo(p, 4); await expect(p.getByTestId("switch-sides")).toBeVisible({ timeout: 25_000 }); } },
  { name: "steady", go: async (p) => { await wheel(p, "Cardio", /Treadmill/); await p.getByTestId("steady-start").tap(); } },
];

for (const size of ["ipad", "short"] as const) {
  for (const s of SESSIONS) {
    test(`${s.name}, ${size}: list, stage and buttons all on screen`, async ({ page }) => {
      test.skip(size === "short" && test.info().project.name !== "ipad-landscape", "one short window is enough");
      await openLibrary(page);
      if (size === "short") await page.setViewportSize(SHORT);
      await s.go(page);
      await page.waitForTimeout(500);              // the slide-in
      const vp = page.viewportSize()!;
      const box = async (sel: string) => (await page.locator(sel).first().boundingBox())!;
      const list = await box(".jmap"), stage = await box(".workout-pane"), row = await box(".workout-controls");
      if (vp.width > vp.height) expect(list.x + list.width).toBeLessThanOrEqual(stage.x);
      else expect(list.y + list.height).toBeLessThanOrEqual(stage.y);
      expect(stage.y + stage.height).toBeLessThanOrEqual(row.y);
      const music = page.getByTestId("music-player");
      const floor = await music.count() ? (await music.boundingBox())!.y : vp.height;
      expect(row.y + row.height, "buttons under the music bar").toBeLessThanOrEqual(floor);
      expect(await page.locator(".workout-controls > *").count()).toBe(5);
      if (vp.width > vp.height) await expect(page.locator(".jmap-marker")).toBeVisible();
      // Everything on the stage is inside the stage.
      const spill = await page.locator(".workout-pane").first().evaluate((pane) => {
        const p = pane.getBoundingClientRect();
        return [...pane.querySelectorAll("*")].filter((e) => !(e instanceof SVGElement) && e.children.length === 0 && e.textContent!.trim())
          .filter((e) => { const r = e.getBoundingClientRect();
            return r.height > 0 && (r.top < p.top - 1 || r.bottom > p.bottom + 1 || r.left < p.left - 1 || r.right > p.right + 1); })
          .map((e) => e.textContent);
      });
      await page.screenshot({ path: `e2e/screenshots/${test.info().project.name}-layout-${s.name}-${size}.png` });
      if (!FORMS.test(s.name)) expect(spill, "cut off").toEqual([]);
    });
  }
}

test("the open music player pushes the buttons up instead of covering them", async ({ page }) => {
  await page.route("https://embed.music.apple.com/**", (r) => r.fulfill({ body: "<html></html>", contentType: "text/html" }));
  await openLibrary(page);
  await wheel(page, /^Core/);
  await start(page);
  await page.getByTestId("music-toggle").tap();
  await page.waitForTimeout(400);
  const row = (await page.locator(".workout-controls").boundingBox())!;
  const music = (await page.getByTestId("music-player").boundingBox())!;
  await page.screenshot({ path: `e2e/screenshots/${test.info().project.name}-layout-music-open.png` });
  expect(row.y + row.height).toBeLessThanOrEqual(music.y);
});

test("ending mobility early shows the moves done, records them, and asks for no effort score", async ({ page }) => {
  await openLibrary(page);
  const notes: string[] = [];
  page.on("request", (r) => { const n = r.url().endsWith("/log") && r.method() === "POST" ? r.postDataJSON().notes : null; if (n) notes.push(n); });
  await wheel(page, /^Mobility/, /^Mobility \d/);
  await start(page);
  await page.getByRole("button", { name: "Set done" }).tap();
  await page.getByRole("button", { name: "More controls" }).tap();
  await page.getByRole("button", { name: "End workout" }).tap();
  await expect(page.getByTestId("gentle-summary")).toContainText(/takes \d+ moves to count as done/);
  await expect(page.getByText(/RPE/)).toHaveCount(0);
  await page.screenshot({ path: `e2e/screenshots/${test.info().project.name}-gentle-end.png` });
  await expect.poll(() => notes).toEqual([expect.stringMatching(/^mobility: 1 of \d+ moves done, 0 min$/)]);
  await page.getByRole("button", { name: "End workout" }).tap();
  await expect(page.getByTestId("gentle-summary")).toHaveCount(0);
});
