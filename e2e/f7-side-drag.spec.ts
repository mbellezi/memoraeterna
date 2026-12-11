// F7 trial finding 12: in Explore, opening topics one after another and dragging the navigator's
// border blanked the window ("Maximum update depth exceeded" in WrappedLabel). The walk opens the
// tree's branches, opens topics in turn and drags the border to its widest and back between them,
// at a short window so the tree is windowed; no page error may be raised and the shell stays drawn.
import { expect, test, type Page } from "@playwright/test";

import { openClone, setContentSize, waitForDatabase } from "./support/app.js";
import { journeysRun } from "./support/profile.js";
import { pressShortcut } from "./support/shortcuts.js";

const handleSelector = '[data-side-resize="navigator"]';

/**
 * Drags the navigator's border by `delta` pixels, starting on the border where it is NOW: the panel
 * stops at its narrowest and widest widths, so the border is not where the previous drag aimed, and
 * a press beside it lands on the page's text and selects it instead of dragging. Returns where the
 * border ended.
 */
async function dragBorder(page: Page, delta: number): Promise<number> {
  const handle = page.locator(handleSelector);
  const box = (await handle.boundingBox())!;
  const from = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(from, y);
  expect(
    await page.evaluate(
      ([x, at, selector]) =>
        Boolean(document.elementFromPoint(x as number, at as number)?.closest(selector as string)),
      [from, y, handleSelector] as const
    ),
    "the pointer is not on the navigator's border before the press"
  ).toBe(true);
  await page.mouse.down();
  const steps = 24;
  for (let at = 1; at <= steps; at += 1) {
    await page.mouse.move(from + (delta * at) / steps, y);
    await page.waitForTimeout(16);
  }
  await page.mouse.up();
  expect(
    await page.evaluate(() => window.getSelection()?.toString() ?? ""),
    "the drag selected text instead of moving the border"
  ).toBe("");
  const after = (await handle.boundingBox())!;
  return after.x + after.width / 2;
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
    const handle = page.locator(handleSelector);
    await expect(handle).toBeVisible();

    const topics = navigator.locator('[role="treeitem"][aria-expanded]');
    const total = Math.min(await topics.count(), 8);
    test.info().annotations.push({ type: "topics walked", description: String(total) });
    for (let at = 0; at < total; at += 1) {
      const row = topics.nth(at);
      if (!(await row.isVisible().catch(() => false))) continue;
      await row.click();
      await page.waitForTimeout(150);
      // To its widest, to its narrowest, then back to the middle: each drag starts on the border
      // where the last one left it, and each must move it.
      const before = (await handle.boundingBox())!;
      const start = before.x + before.width / 2;
      const widest = await dragBorder(page, 420);
      expect(widest, `topic ${at}: the border did not move right`).toBeGreaterThan(start);
      const narrowest = await dragBorder(page, -640);
      expect(narrowest, `topic ${at}: the border did not move left`).toBeLessThan(widest);
      const middle = await dragBorder(page, 180);
      expect(middle, `topic ${at}: the border did not come back`).toBeGreaterThan(narrowest);
      test.info().annotations.push({
        type: `topic ${at} border x`,
        description: [start, widest, narrowest, middle].map(Math.round).join(" → ")
      });
      expect(errors, `page errors after topic ${at}`).toEqual([]);
      await expect(page.locator('[data-surface="shell"]').first()).toBeVisible();
    }
  } finally {
    await session.close();
  }
});
