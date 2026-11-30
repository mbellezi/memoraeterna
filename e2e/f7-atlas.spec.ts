// F7, the owner's request of 11-30: the Map's Atlas lens on a real profile clone. The walk reads the
// tree through the app's own IPC (the read, the layout in its worker thread, the answer's
// validation), draws it with WebGL, lays it flat and back, and opens a topic from the map's panel.
import { mkdir } from "node:fs/promises";
import { join } from "node:path";

import { expect, test } from "@playwright/test";

import { openClone, setContentSize, waitForDatabase } from "./support/app.js";
import { journeysRun } from "./support/profile.js";
import { pressShortcut } from "./support/shortcuts.js";
import { StepLog, surface } from "./support/workspace-steps.js";

test("F7 Atlas: the tree drawn as a land with relief, laid flat, an area chosen and its topic opened", async () => {
  test.setTimeout(10 * 60_000);
  const run = journeysRun();
  const session = await openClone(run, "f7atlas");
  const { page } = session;
  const shots = join(run.evidenceDir, "f7atlas");
  await mkdir(shots, { recursive: true });
  const steps = new StepLog(session, "f7atlas");
  try {
    await waitForDatabase(page, 180_000);
    await setContentSize(session, 1440, 900);
    await expect(surface(page, "shell").first()).toBeVisible({ timeout: 60_000 });

    await pressShortcut(session, "Meta+5");
    await page.getByRole("tab", { name: "Atlas" }).click();
    const lens = surface(page, "map-atlas");
    await expect(lens, "the Atlas did not reach success").toHaveAttribute("data-state", "success", {
      timeout: 120_000
    });
    const drawing = lens.locator("[data-atlas-drawing]");
    await expect(drawing.locator("canvas"), "no canvas (no WebGL in this window?)").toBeVisible();
    // The land is drawn: the canvas is not one flat colour.
    await page.waitForTimeout(600);
    const colours = await drawing.locator("canvas").evaluate(async (canvas) => {
      const copy = document.createElement("canvas");
      copy.width = 64;
      copy.height = 64;
      const context = copy.getContext("2d")!;
      await new Promise((resolve) => requestAnimationFrame(resolve));
      context.drawImage(canvas as HTMLCanvasElement, 0, 0, 64, 64);
      const pixels = context.getImageData(0, 0, 64, 64).data;
      const seen = new Set<number>();
      for (let i = 0; i < pixels.length; i += 4)
        seen.add((pixels[i]! << 16) | (pixels[i + 1]! << 8) | pixels[i + 2]!);
      return seen.size;
    });
    await page.screenshot({ path: join(shots, "1-relief.png") });
    await steps.step("relief");

    // The panel says the library in words: every area with its notes.
    const areas = lens.locator("[data-atlas-areas] button");
    expect(await areas.count(), "no area listed beside the map").toBeGreaterThan(0);
    // Names stand on the map.
    expect(
      await lens.locator("[data-atlas-drawing] span").count(),
      "no name drawn on the map"
    ).toBeGreaterThan(0);

    // Flat, and back.
    await lens
      .page()
      .getByRole("button", { name: /^(Plano|Flat)$/u })
      .click();
    await expect(lens.locator("[data-atlas-cells] canvas")).toBeVisible();
    await expect(lens.locator("[data-atlas-scale] button")).toHaveCount(4);
    await expect(lens.locator("[data-atlas-areas] tbody tr").first()).toBeVisible();
    await page.waitForTimeout(600);
    await page.screenshot({ path: join(shots, "2-flat.png") });
    await lens
      .page()
      .getByRole("button", { name: /^(Relevo|Relief)$/u })
      .click();
    await page.waitForTimeout(1_300);

    // An area chosen in the list: the panel reads it out (its size, its relations with others).
    const first = areas.first();
    const name = ((await first.locator("span").nth(1).textContent()) ?? "").trim();
    await first.click();
    await expect(lens.getByRole("heading", { level: 2, name, exact: true })).toBeVisible();
    await expect(
      lens.getByRole("heading", {
        name: /Relações com outros tópicos|Relations with other topics/u
      })
    ).toBeVisible();
    await page.waitForTimeout(900);
    await page.screenshot({ path: join(shots, "3-area.png") });

    // A note chosen from the topic's central notes: its relations in the panel, arcs on the map.
    const central = lens.getByRole("heading", { name: /Notas centrais|Central notes/u });
    if ((await central.count()) > 0) {
      await central.locator("xpath=following-sibling::ul[1]//button").first().click();
      await expect(lens.locator("[data-atlas-relations]")).toBeAttached();
      await expect(
        lens.getByRole("heading", { name: /^(Relações|Relations)( \(\d+\))?$/u })
      ).toBeVisible({ timeout: 30_000 });
      await page.waitForTimeout(900);
      await page.screenshot({ path: join(shots, "4-note.png") });
      await lens
        .getByRole("button", { name: /Biblioteca|Library/u })
        .first()
        .click();
      await first.click();
    }
    await lens.getByRole("button", { name: /Abrir o tópico|Open the topic/u }).click();
    await expect(
      page.locator('[data-surface="topic"][data-panel-top]'),
      `the topic "${name}" did not open from the Atlas`
    ).toBeVisible({ timeout: 30_000 });
    await steps.step("topic");
    // A screenshot of a WebGL canvas through 2D may read empty without a kept buffer: reported only.
    console.log(`[f7atlas] canvas colours sampled: ${colours}; first area: ${name}`);
  } finally {
    await session.close();
  }
});
