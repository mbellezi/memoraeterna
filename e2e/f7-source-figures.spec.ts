// Source figures (F7, the owner's request of 12-10): a PDF import keeps crops of its pictures,
// tables and display formulas, and the Source page's "Conteúdo" shows them where the text links
// them. Two pages of the OCR bench corpus (git-ignored `.cache/ocr-bench/corpus`), a flowchart and a
// drawing, then a table and a formula, are imported on a BASE-J clone in "Só guardar" (no AI request:
// the formula stays unread and shows its crop). Checked in the built app:
//   - the pictures are drawn from stored files (`data:image/png`), never from a path or the network;
//   - the table carries "Ver original", which opens its crop; the unread formula shows its crop;
//   - "Modo leitura" off shows the stored Markdown with its `memora-asset:` links, on again the
//     reading; the crops are rows of role `crop` owned by the source;
//   - "Reconverter do original" converts the stored PDF again: the same file gives the same text
//     (its crops named afresh), so nothing is saved and the page says so.
//   - each picture is followed by its note (figure notes): an AI description where the writer reads
//     images, else the text read inside it. The cassette does not hold the descriptions: the launch
//     misses one `text-generation` call per picture and shows the read text (on a BASE-J built since
//     the formula OCR, also one `document-ocr` call). A record run cannot add them, since it launches
//     only the profiles of `recordProfiles` (`support/record.ts`), and this one is not among them.
// Not a gating journey: run it with its own `--grep`.
import { existsSync } from "node:fs";
import { join } from "node:path";

import { createTranslator, normalizeLanguageCode } from "@app/i18n";
import { expect, test, type Locator, type Page } from "@playwright/test";

import {
  captureStep,
  followSystemTheme,
  invokeApp,
  openClone,
  setContentSize,
  waitForDatabase
} from "./support/app.js";
import { openProfileDb, type ProfileDb } from "./support/db.js";
import { stubOpenDialog } from "./support/dialog.js";
import { journeysRun } from "./support/profile.js";

const importPage = (page: Page, name: string): Locator =>
  page.locator(`[data-import-page="${name}"]`);
const pagePrimary = (page: Page, name: string): Locator =>
  importPage(page, name).locator("button").filter({ hasText: "⌘↵" });

test("F7 source figures: a PDF's pictures, table and formula crops are kept and shown", async () => {
  test.setTimeout(20 * 60_000);
  const run = journeysRun();
  const corpus = join(run.repoRoot, ".cache/ocr-bench/corpus");
  const pdfs = ["en-diagram.pdf", "en-tables.pdf"].map((name) => join(corpus, name));
  test.skip(!pdfs.every((path) => existsSync(path)), "the OCR bench corpus is not on this machine");
  const session = await openClone(run, "f7-figures");
  const { page } = session;
  let db: ProfileDb | null = null;
  try {
    await waitForDatabase(page, 180_000);
    await setContentSize(session, 1440, 900);
    await expect(page.locator('[data-surface="shell"]').first()).toBeVisible({ timeout: 60_000 });
    await followSystemTheme(session);
    db = await openProfileDb(session.userDataDir);
    const { language } = await invokeApp<{ language: string }>(page, "settings.getApp");
    const t = createTranslator(normalizeLanguageCode(language));

    // "Só guardar" for the imports of this run: no AI request is made.
    await page.getByRole("button", { name: t("workspace.titleBar.addMore"), exact: true }).click();
    await page.getByRole("menuitem", { name: t("addFlow.menu.more"), exact: true }).click();
    await expect(importPage(page, "import-start")).toBeVisible({ timeout: 60_000 });
    await importPage(page, "import-start").locator("button[aria-expanded]").first().click();
    await page.locator(`[data-field="options-mode-storeOnly"]`).click();
    await page.keyboard.press("Escape");

    const sourceIds: string[] = [];
    for (const [index, pdf] of pdfs.entries()) {
      if (index > 0) {
        await page
          .getByRole("button", { name: t("workspace.titleBar.addMore"), exact: true })
          .click();
        await page.getByRole("menuitem", { name: t("addFlow.menu.more"), exact: true }).click();
        await expect(importPage(page, "import-start")).toBeVisible({ timeout: 60_000 });
      }
      const before = await db.query<{ id: string }>("select id::text as id from source_items");
      await stubOpenDialog(session.electronApp, [pdf]);
      await importPage(page, "import-start").locator("[data-drop-zone] button").click();
      // A details page or a structure page may stand between the file and the source: go on.
      const top = page.locator('[data-surface="source"][data-panel-top]');
      for (let step = 0; step < 3; step += 1) {
        const compose = importPage(page, "import-compose");
        const structure = importPage(page, "import-structure");
        await expect(top.or(compose).or(structure).first()).toBeVisible({ timeout: 180_000 });
        if (await compose.isVisible()) await pagePrimary(page, "import-compose").click();
        else if (await structure.isVisible()) await pagePrimary(page, "import-structure").click();
        else break;
      }
      await expect(top.getByRole("heading", { level: 1 }).first()).toBeVisible({
        timeout: 120_000
      });
      const after = await db.query<{ id: string }>("select id::text as id from source_items");
      const added = after.map((row) => row.id).filter((id) => !before.some((r) => r.id === id));
      expect(added.length, `${pdf}: one new source`).toBeGreaterThan(0);
      sourceIds.push(...added);
      if (index === 0) {
        // The flowchart and the drawing, drawn from their stored files.
        await top
          .getByRole("tab", { name: new RegExp(`^${t("sourcePage.content")}`, "u") })
          .click();
        await expect(top.locator('[data-reading-mode="rendered"]')).toBeVisible({
          timeout: 30_000
        });
        await expect(top.locator('figure img[src^="data:image/png"]')).toHaveCount(2, {
          timeout: 30_000
        });
        await top.locator("figure").first().scrollIntoViewIfNeeded();
        await captureStep(session, "f7-figures", 0, "pictures");
        // Each picture's note under it: the AI description where the writer reads images, else
        // the text read inside the picture (the drawing's labels).
        const notes = top.locator("[data-figure-note]");
        await expect(notes).toHaveCount(2);
        await expect(notes.last()).toContainText("Medium 1");
        await notes.last().scrollIntoViewIfNeeded();
        await captureStep(session, "f7-figures", 5, "figure-note");
      }
    }

    const crops = await db.query<{ kind: string; owned: boolean }>(
      `select metadata->>'kind' as kind, source_item_id is not null as owned
         from document_assets where role = 'crop' and source_item_id = any($1::uuid[])`,
      [sourceIds]
    );
    expect(new Set(crops.map((row) => row.kind))).toEqual(new Set(["picture", "table", "formula"]));

    // The last import (table and formula) is on top; its "Conteúdo".
    const panel = page.locator('[data-surface="source"][data-panel-top]');
    await panel.getByRole("tab", { name: new RegExp(`^${t("sourcePage.content")}`, "u") }).click();
    const reading = panel.locator('[data-reading-mode="rendered"]');
    await expect(reading).toBeVisible({ timeout: 30_000 });
    const show = panel.getByRole("button", { name: t("markdown.asset.showOriginal") }).first();
    await expect(show).toBeVisible({ timeout: 30_000 });
    // The unread formula shows its crop inline, drawn from the stored file.
    await expect(panel.locator('img[src^="data:image/png"]').first()).toBeVisible({
      timeout: 30_000
    });
    await show.click();
    await expect(
      panel.getByRole("button", { name: t("markdown.asset.hideOriginal") }).first()
    ).toBeVisible();
    await captureStep(session, "f7-figures", 1, "table-original");
    // The unread formula: its crop where its text would be.
    await panel.locator('figure img[src^="data:image/png"]').last().scrollIntoViewIfNeeded();
    await captureStep(session, "f7-figures", 3, "formula-crop");

    // Raw Markdown: the links as stored; then the reading again.
    await panel.getByRole("button", { name: t("sourcePage.reader.readingMode") }).click();
    const raw = panel.locator('[data-reading="markdown"]').first();
    await expect(raw).toBeVisible();
    await expect(raw).toContainText('"original")');
    await expect(raw).toContainText("memora-asset:");
    await captureStep(session, "f7-figures", 2, "raw-markdown");
    await panel.getByRole("button", { name: t("sourcePage.reader.readingMode") }).click();
    await expect(panel.locator('[data-reading-mode="rendered"]')).toBeVisible();

    // "Reconverter do original": the stored PDF through Docling again, compared without crop ids.
    const revisions = async () =>
      (
        await db!.query<{ count: string }>(
          "select count(*)::text as count from documents where source_item_id = any($1::uuid[])",
          [sourceIds]
        )
      )[0]?.count;
    const before = await revisions();
    await panel.locator("[data-source-reconvert]").click();
    await expect(panel.locator('[data-source-reconvert-status="done"]')).toHaveText(
      t("sourcePage.reconvert.unchanged"),
      { timeout: 180_000 }
    );
    expect(await revisions()).toBe(before);
    await captureStep(session, "f7-figures", 4, "reconvert");

    const remote = await page.evaluate(
      () =>
        [...document.querySelectorAll("img")].filter(
          (image) => !image.src.startsWith("data:") && !image.src.startsWith("file:")
        ).length
    );
    expect(remote, "no image is loaded from anywhere but a stored file").toBe(0);
  } finally {
    await db?.close();
    await session.close();
  }
});
