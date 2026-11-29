// F7 trial findings 11 and 13: the context panel is widened by its border, its tab row shows as many
// tabs as its width holds (in the owner's order of 11-29) and never cuts one, and the width chosen is
// kept on this device. The walk drags the panel's border through its widths and, at each, reads the
// row: the last item (a tab or "Mais") ends inside the row, and a wider panel never shows fewer tabs.
// Then a reload keeps the width last chosen.
import { mkdir } from "node:fs/promises";
import { join } from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { openClone, setContentSize, waitForDatabase } from "./support/app.js";
import { journeysRun } from "./support/profile.js";
import { pressShortcut } from "./support/shortcuts.js";

async function dragBy(page: Page, delta: number) {
  const box = (await page.locator('[data-side-resize="context"]').boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  const steps = 12;
  for (let at = 1; at <= steps; at += 1) {
    await page.mouse.move(x + (delta * at) / steps, y);
    await page.waitForTimeout(16);
  }
  await page.mouse.up();
}

interface RowRead {
  panel: number;
  tabs: string[];
  more: boolean;
  right: number;
  boxRight: number;
}

const readRow = (page: Page) =>
  page.evaluate((): RowRead | null => {
    const content = document.querySelector<HTMLElement>('[data-fit="context-tabs"]');
    const box = content?.parentElement;
    const panel = document.querySelector<HTMLElement>(
      '[data-side-resize="context"]'
    )?.parentElement;
    if (!content || !box || !panel) return null;
    const tabs = [...content.querySelectorAll<HTMLElement>('[role="tab"]')];
    const items = [
      ...content.querySelectorAll<HTMLElement>('[role="tab"], [aria-haspopup="menu"]')
    ];
    return {
      panel: Math.round(panel.getBoundingClientRect().width),
      tabs: tabs.map((tab) => tab.textContent ?? ""),
      more: Boolean(content.querySelector('[aria-haspopup="menu"]')),
      right: Math.round(Math.max(...items.map((item) => item.getBoundingClientRect().right))),
      boxRight: Math.round(box.getBoundingClientRect().right)
    };
  });

test("F7 findings 11 and 13: the context panel widens by its border, its tabs fill the row uncut, its width is kept", async () => {
  test.setTimeout(15 * 60_000);
  const run = journeysRun();
  const session = await openClone(run, "f7tabs");
  const { page } = session;
  const shots = join(run.evidenceDir, "f7tabs");
  await mkdir(shots, { recursive: true });
  try {
    await waitForDatabase(page, 180_000);
    await setContentSize(session, 1600, 800);
    await expect(page.locator('[data-surface="shell"]').first()).toBeVisible({ timeout: 60_000 });
    await pressShortcut(session, "Meta+2");
    const handle = page.locator('[data-side-resize="context"]');
    await expect(handle).toBeVisible({ timeout: 60_000 });

    const failures: string[] = [];
    const reads: RowRead[] = [];
    for (const delta of [0, -40, -80, -120, -160, -200, -300]) {
      await handle.dblclick();
      await page.waitForTimeout(100);
      if (delta !== 0) await dragBy(page, delta);
      await page.waitForTimeout(200);
      const read = await readRow(page);
      if (!read) {
        failures.push(`delta ${delta}: no tab row`);
        continue;
      }
      reads.push(read);
      if (read.right > read.boxRight)
        failures.push(
          `panel ${read.panel}: the row's last item ends at ${read.right}, past ${read.boxRight}`
        );
      await page.screenshot({
        path: join(shots, `tabs-${String(read.panel)}.png`),
        clip: { x: 1600 - read.panel - 8, y: 0, width: read.panel + 8, height: 130 }
      });
    }
    test.info().annotations.push({
      type: "tab rows",
      description: reads
        .map((read) => `${read.panel}: ${read.tabs.length}${read.more ? "+Mais" : ""}`)
        .join("; ")
    });
    for (let at = 1; at < reads.length; at += 1)
      if (reads[at]!.tabs.length < reads[at - 1]!.tabs.length)
        failures.push(`panel ${reads[at]!.panel} shows fewer tabs than ${reads[at - 1]!.panel}`);
    const least = reads[0]!;
    expect(least.tabs, "the least width's tabs, in the owner's order").toEqual([
      "Conexões",
      "Evidência",
      "Menções"
    ]);
    expect(reads.at(-1)!.tabs, "the widest panel's tabs").toEqual([
      "Conexões",
      "Evidência",
      "Menções",
      "Grafo",
      "Perguntar",
      "Histórico"
    ]);
    expect(failures).toEqual([]);

    // The width last chosen is kept on this device.
    const chosen = reads.at(-1)!.panel;
    await page.reload();
    await expect(page.locator('[data-surface="shell"]').first()).toBeVisible({ timeout: 60_000 });
    await expect(handle).toBeVisible({ timeout: 60_000 });
    await expect
      .poll(async () => (await readRow(page))?.panel, {
        message: "the chosen width after a reload"
      })
      .toBe(chosen);
  } finally {
    await session.close();
  }
});
