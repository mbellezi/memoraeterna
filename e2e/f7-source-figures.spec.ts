// Source figures (F7, the owner's request of 12-10): a PDF import keeps crops of its pictures,
// tables and display formulas, and the Source page's "Conteúdo" shows them where the text links
// them. Two pages of the OCR bench corpus (git-ignored `.cache/ocr-bench/corpus`), a flowchart and a
// drawing, then a table and a formula, are imported on a BASE-J clone in "Só guardar" (no summary,
// note or embedding). Checked in the built app:
//   - the pictures are drawn from stored files (`data:image/png`), never from a path or the network;
//   - the table carries "Ver original", which opens its crop; the formula shows as math with its own
//     "Ver original" where the OCR route read it, else its crop where its text would be;
//   - "Modo leitura" off shows the stored Markdown with its `memora-asset:` links, on again the
//     reading; the crops are rows of role `crop` owned by the source;
//   - "Reconverter do original" converts the stored PDF again (its crops named afresh): when the
//     text comes out the same nothing is saved and the page says so; when the AI words a picture's
//     description or a formula differently the second time, the new text is saved as a revision.
//   - each picture is followed by its note (figure notes): an AI description where the writer reads
//     images, else the text read inside it.
// Even in "Só guardar" the conversion makes AI calls, the person having started the import: one
// `text-generation` call (with the image) per picture for its description, and one `document-ocr`
// call per formula, in the import and again in the reconversion. BASE-J installs no local OCR model,
// so under its Hybrid preset the formula goes to the remote writer (`remoteFallback`). A record run
// launches this profile (`f7-figures`, `recordProfiles` in `support/record.ts`) with the real
// writer, records those calls, requires a description for both pictures and lets the clone's work
// settle before the app quits; a replay serves them from the cassette, and a miss fails the launch.
// Not a gating journey: replay it with its own `--grep "F7 source figures"`.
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
import { openProfileDb, waitForSettled, type ProfileDb } from "./support/db.js";
import { stubOpenDialog } from "./support/dialog.js";
import { journeysRun } from "./support/profile.js";
import { recordMode, recordTestTimeoutMs, recordTimeout } from "./support/record.js";

const importPage = (page: Page, name: string): Locator =>
  page.locator(`[data-import-page="${name}"]`);
const pagePrimary = (page: Page, name: string): Locator =>
  importPage(page, name).locator("button").filter({ hasText: "⌘↵" });

test("F7 source figures: a PDF's pictures, table and formula crops are kept and shown", async () => {
  // A record run (global setup checked its credential): longer waits, the clone's work settled at the end.
  const recording = recordMode();
  test.setTimeout(recording ? recordTestTimeoutMs : 20 * 60_000);
  const run = journeysRun();
  const corpus = join(run.repoRoot, ".cache/ocr-bench/corpus");
  const pdfs = ["en-diagram.pdf", "en-tables.pdf"].map((name) => join(corpus, name));
  const corpusHere = pdfs.every((path) => existsSync(path));
  // A record run must make this launch (its take is void without it): it says why here, where a
  // skip would leave only record.json's missing launch to say it.
  if (recording && !corpusHere)
    throw new Error(`A record run needs the OCR bench corpus: ${pdfs.join(", ")} not found`);
  test.skip(!corpusHere, "the OCR bench corpus is not on this machine");
  const session = await openClone(run, "f7-figures");
  const { page } = session;
  let db: ProfileDb | null = null;
  let importStarted = false;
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
      importStarted = true;
      await importPage(page, "import-start").locator("[data-drop-zone] button").click();
      // A details page or a structure page may stand between the file and the source: go on. The
      // conversion describes the pictures and reads the formula before either shows (live in a record).
      const top = page.locator('[data-surface="source"][data-panel-top]');
      for (let step = 0; step < 3; step += 1) {
        const compose = importPage(page, "import-compose");
        const structure = importPage(page, "import-structure");
        await expect(top.or(compose).or(structure).first()).toBeVisible({
          timeout: recordTimeout(180_000, recording)
        });
        if (await compose.isVisible()) await pagePrimary(page, "import-compose").click();
        else if (await structure.isVisible()) await pagePrimary(page, "import-structure").click();
        else break;
      }
      await expect(top.getByRole("heading", { level: 1 }).first()).toBeVisible({
        timeout: recordTimeout(120_000, recording)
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
        // the text read inside the picture (the drawing's labels). A record run's writer reads
        // images, so both are descriptions there, and in a replay of its take.
        const notes = top.locator("[data-figure-note]");
        await expect(notes).toHaveCount(2);
        const kinds = await notes.evaluateAll((asides) =>
          asides.map((aside) => aside.getAttribute("data-figure-note"))
        );
        if (recording)
          expect(kinds, "the record's writer did not describe both pictures").toEqual([
            "description",
            "description"
          ]);
        if (kinds.at(-1) === "text") await expect(notes.last()).toContainText("Medium 1");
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
    // The formula as the OCR route left it: read, it is math with its own "Ver original" (a record,
    // and a replay of its take); unread (no route, or a miss), its crop shows inline, drawn from the
    // stored file.
    const formulaRead = (await panel.locator("[data-markdown-math]").count()) > 0;
    test.info().annotations.push({ type: "formula", description: formulaRead ? "read" : "unread" });
    if (!formulaRead)
      await expect(panel.locator('img[src^="data:image/png"]').first()).toBeVisible({
        timeout: 30_000
      });
    await show.click();
    await expect(
      panel.getByRole("button", { name: t("markdown.asset.hideOriginal") }).first()
    ).toBeVisible();
    await expect(panel.locator('img[src^="data:image/png"]').first()).toBeVisible({
      timeout: 30_000
    });
    await captureStep(session, "f7-figures", 1, "table-original");
    // The formula: its math, or its crop where its text would be (the step keeps its name).
    await (
      formulaRead
        ? panel.locator("[data-markdown-math]").last()
        : panel.locator('figure img[src^="data:image/png"]').last()
    ).scrollIntoViewIfNeeded();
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
    // The reconversion asks the AI again (the formula's read, a picture's description), and a live
    // writer does not answer twice in the same words: the page then says the text was converted and
    // saved, and one more revision exists. When both answers agree it says the text is the same and
    // saves nothing. Both are the product's truth; the record's take decides which a replay shows.
    const status = panel.locator('[data-source-reconvert-status="done"]');
    await expect(status).toBeVisible({ timeout: recordTimeout(180_000, recording) });
    const said = (await status.textContent())?.trim();
    const unchanged = said === t("sourcePage.reconvert.unchanged");
    expect(
      unchanged || said === t("sourcePage.reconvert.done"),
      `the reconversion ended with an unexpected message: "${said}"`
    ).toBe(true);
    test.info().annotations.push({
      type: "reconversion",
      description: unchanged ? "same text, nothing saved" : "another text, saved as a new revision"
    });
    if (unchanged) expect(await revisions()).toBe(before);
    else expect(Number(await revisions())).toBeGreaterThan(Number(before));
    await captureStep(session, "f7-figures", 4, "reconvert");

    const remote = await page.evaluate(
      () =>
        [...document.querySelectorAll("img")].filter(
          (image) => !image.src.startsWith("data:") && !image.src.startsWith("file:")
        ).length
    );
    expect(remote, "no image is loaded from anywhere but a stored file").toBe(0);
  } finally {
    // A record run lets the clone's work settle before the app quits, whatever the journey's bars
    // said: work left queued or running at quit is a reason to void the take (`record-summary.ts`).
    // The clone's queue stays paused, as BASE-J left it: what the pause holds is set aside, not awaited.
    if (recording && importStarted && db)
      await waitForSettled(db, { timeoutMs: recordTimeout(15 * 60_000, recording) }).catch(
        (error: unknown) => {
          console.error(
            `F7 source figures record: the work did not settle (${error instanceof Error ? error.message : String(error)})`
          );
        }
      );
    await db?.close();
    await session.close();
  }
});
