// F7, the owner's requests of 11-30 on the Map's Grafo: at rest the most connected fifth of the notes
// is named (it was three); Shift held names every note on screen; the key reminds of Shift and of
// the right click that centres a note; and the graph, an area, draws no focus ring (not for a lone
// Shift, not for the keyboard: the owner's choice of 2026-12-03).
import { mkdir } from "node:fs/promises";
import { join } from "node:path";

import { expect, test, type Locator } from "@playwright/test";

import { openClone, setContentSize, waitForDatabase } from "./support/app.js";
import { journeysRun } from "./support/profile.js";
import { pressShortcut } from "./support/shortcuts.js";
import { StepLog, surface } from "./support/workspace-steps.js";

/** The canvas's pixels once two shots a beat apart are the same. */
async function stableShot(canvas: Locator): Promise<Buffer> {
  let last = await canvas.screenshot();
  for (let attempt = 0; attempt < 20; attempt += 1) {
    await canvas.page().waitForTimeout(250);
    const next = await canvas.screenshot();
    if (next.equals(last)) return next;
    last = next;
  }
  throw new Error("The canvas never settled on one frame (it kept changing for 5 s)");
}

test("F7 Grafo names: Shift held names every note, the key says so, and Shift draws no ring", async () => {
  test.setTimeout(10 * 60_000);
  const run = journeysRun();
  const session = await openClone(run, "f7names");
  const { page } = session;
  const shots = join(run.evidenceDir, "f7names");
  await mkdir(shots, { recursive: true });
  const steps = new StepLog(session, "f7names");
  try {
    await waitForDatabase(page, 180_000);
    await setContentSize(session, 1440, 900);
    await expect(surface(page, "shell").first()).toBeVisible({ timeout: 60_000 });
    await pressShortcut(session, "Meta+5");
    await page.getByRole("tab", { name: "Grafo" }).click();
    // The Grafo opens on the whole library as a globe (the owner's request of 2026-12-10): this
    // journey reads one branch.
    await page.locator("[data-map-graph-scope]").getByRole("button", { name: "Um ramo" }).click();
    const lens = page.locator('[data-surface="map-relations"]:visible');
    await expect(lens).toHaveAttribute("data-state", "success", { timeout: 90_000 });
    const canvas = lens.locator('[role="application"]');
    await expect(canvas).toBeVisible();

    // The key reminds of the two quiet moves (under 1200 px it is folded: "Como ler" opens it).
    const fold = lens.getByRole("button", { name: /Como ler|How to read/u });
    if ((await fold.count()) > 0 && (await fold.first().getAttribute("aria-expanded")) === "false")
      await fold.first().click();
    // The two moves as keycaps (the owner's request of 2026-12-03): ⇧ and the mouse's right button,
    // each named for assistive technology, each beside what it does.
    const shortcuts = lens.locator("[data-branch-shortcut-key]").first();
    await expect(shortcuts).toBeVisible();
    await expect(shortcuts.locator('kbd[title="Shift"]')).toBeVisible();
    await expect(shortcuts.getByText(/o nome de todas as notas|every note's name/u)).toBeVisible();
    await expect(shortcuts.locator("kbd[title]").nth(1)).toHaveAttribute(
      "title",
      /clique direito|right click/u
    );

    // A click on an empty corner gives the canvas the focus by the pointer; the pointer then leaves.
    const box = (await canvas.boundingBox())!;
    await page.mouse.click(box.x + 6, box.y + box.height - 6);
    await page.mouse.move(5, 5);
    const rest = await stableShot(canvas);
    await page.screenshot({ path: join(shots, "1-rest.png") });

    await page.keyboard.down("Shift");
    const held = await stableShot(canvas);
    await page.screenshot({ path: join(shots, "2-shift.png") });
    expect(held.equals(rest), "Shift held changed nothing on the Grafo").toBe(false);
    expect(
      await canvas.evaluate((host) => getComputedStyle(host).outlineStyle),
      "Shift drew a focus ring around the Grafo"
    ).toBe("none");
    await page.keyboard.up("Shift");
    const after = await stableShot(canvas);
    expect(after.equals(rest), "the names did not go back when Shift was released").toBe(true);

    // An area draws no ring even for the keyboard (the owner's choice of 2026-12-03: rings only on
    // controls); an arrow key still moves the cursor, which the readout follows.
    await page.keyboard.press("ArrowRight");
    expect(
      await canvas.evaluate((host) => {
        const style = getComputedStyle(host);
        return (
          style.outlineStyle === "none" ||
          /^(transparent|rgba\(0, 0, 0, 0\))$/u.test(style.outlineColor)
        );
      }),
      "an arrow key drew a focus ring around the Grafo"
    ).toBe(true);
    await steps.step("names");
  } finally {
    await session.close();
  }
});
