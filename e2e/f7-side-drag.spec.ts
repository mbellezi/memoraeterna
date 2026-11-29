// F7 trial finding 12: in Explore, opening topics one after another and dragging the navigator's
// border blanked the window ("Maximum update depth exceeded" in WrappedLabel). The walk opens the
// tree's branches, opens topics in turn and drags the border to its widest and back between them,
// at a short window so the tree is windowed; no page error may be raised and the shell stays drawn.
import { expect, test, type Page } from "@playwright/test";

import { openClone, setContentSize, waitForDatabase } from "./support/app.js";
import { journeysRun } from "./support/profile.js";
import { pressShortcut } from "./support/shortcuts.js";

async function drag(page: Page, from: number, to: number, y: number) {
  await page.mouse.move(from, y);
  await page.mouse.down();
  const steps = 24;
  for (let at = 1; at <= steps; at += 1) {
    await page.mouse.move(from + ((to - from) * at) / steps, y);
    await page.waitForTimeout(16);
  }
  await page.mouse.up();
}

test("F7 finding 12: dragging the navigator's border while topics open never blanks the window", async () => {
  test.setTimeout(15 * 60_000);
  const run = journeysRun();
  const session = await openClone(run, "f7drag");
  const { page } = session;
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  try {
    await waitForDatabase(page, 180_000);
    await setContentSize(session, 1440, 640);
    await expect(page.locator('[data-surface="shell"]').first()).toBeVisible({ timeout: 60_000 });
    await page.evaluate(() => localStorage.removeItem("memora.sideWidths.v1"));
    await pressShortcut(session, "Meta+2");
    const navigator = page.locator('[data-region="navigator"]');
    await expect(navigator.locator('[role="treeitem"]').first()).toBeVisible({ timeout: 60_000 });

    // Every branch open, so the tree is taller than its window.
    for (let pass = 0; pass < 3; pass += 1) {
      const closed = navigator.locator('[role="treeitem"][aria-expanded="false"]');
      const count = Math.min(await closed.count(), 12);
      for (let at = 0; at < count; at += 1) {
        const row = closed.first();
        if (!(await row.isVisible().catch(() => false))) break;
        await row.focus();
        await page.keyboard.press("ArrowRight");
        await page.waitForTimeout(50);
      }
    }
    const handle = page.locator('[data-side-resize="navigator"]');
    await expect(handle).toBeVisible();

    const topics = navigator.locator('[role="treeitem"][aria-expanded]');
    const total = Math.min(await topics.count(), 8);
    test.info().annotations.push({ type: "topics walked", description: String(total) });
    for (let at = 0; at < total; at += 1) {
      const row = topics.nth(at);
      if (!(await row.isVisible().catch(() => false))) continue;
      await row.click();
      await page.waitForTimeout(150);
      const box = (await handle.boundingBox())!;
      const x = box.x + box.width / 2;
      const y = box.y + box.height / 2;
      await drag(page, x, x + 420, y);
      await drag(page, x + 420, x - 40, y);
      await drag(page, x - 40, x + 180, y);
      expect(errors, `page errors after topic ${at}`).toEqual([]);
      await expect(page.locator('[data-surface="shell"]').first()).toBeVisible();
    }
  } finally {
    await session.close();
  }
});
