// The manual-entry composer (F6 T236, D46): what only Electron has, the native undo stack, the
// clipboard with its `text/html` and the paste events, checked on a BASE-J clone. Not a gating
// journey: no measurement run runs it; T236 names it with its own `--grep` by day, twice.
//
// Every save is in "Só guardar" (`import_only`): no AI request is made, and the harness refuses a
// miss. The steps:
//   - the gesture counts: ⌘⇧N, ⌘↵ = 2; Add's chevron, "Escrever uma nota", ⌘↵ = 3 (typing is no
//     gesture, `support/gestures.ts`);
//   - ⌘Z after a toolbar action, a key (⌘B), a list continuation and a converted paste brings the
//     text before it back;
//   - each HTML fixture (web page, Word, Google Docs) written to Electron's clipboard as `text/html`
//     and pasted, converted; ⌘⇧V pastes plain text;
//   - ⌘⇧K in the editor inserts a link and does not open the palette (⌘K is the menu's);
//   - a 1 MB text (built here from `lecture.txt`, never a committed 1 MB file) pasted, and the next
//     keystroke's echo, reported (calibrated, no bar yet);
//   - save and write another; two drafts kept ("Salvar rascunho", and Cmd-W), a new composer empty,
//     both listed in the Library, one continued from there (F7, the owner's request of 11-29);
//   - one "Repetir da anterior" step: save, ⌘⇧↵, Repetir, Desfazer, Repetir, save: the second source
//     holds the values.
//
// Keys: a key Playwright injects never reaches the native menu (`support/shortcuts.ts`), so a menu
// accelerator goes through `pressShortcut` (Cmd-W) and an Edit menu role (Cmd-Z, Cmd-A, Cmd-V) runs
// as the menu runs it, on the window's web contents (`editRole`); the composer's own keys (Cmd-Shift-N,
// Cmd-Enter, Cmd-B, Cmd-Shift-K, Cmd-Shift-V) are page keys and are pressed.
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { createTranslator } from "@app/i18n";
import { expect, test, type Page } from "@playwright/test";

import {
  cassetteMisses,
  defaultLocale,
  openClone,
  runCassetteDir,
  waitForDatabase,
  type MemoraSession
} from "./support/app.js";
import { openProfileDb, type ProfileDb } from "./support/db.js";
import { installGestureCounter, readGestures, resetGestures } from "./support/gestures.js";
import { journeysRun } from "./support/profile.js";
import { pressShortcut } from "./support/shortcuts.js";

const t = createTranslator(defaultLocale);
const fixtures = join(
  "apps",
  "desktop",
  "src",
  "renderer",
  "workspace",
  "panels",
  "import",
  "composer",
  "__fixtures__"
);
const text = (page: Page) => page.locator(`[data-field="compose-text"]`);
const valueOf = (page: Page) => text(page).inputValue();

/** "Só guardar" before the composer opens: Add's mode, read when the window loads. */
async function storeOnly(session: MemoraSession): Promise<void> {
  await session.page.evaluate(() => localStorage.setItem("memora.add.importMode", "storeOnly"));
  await session.page.reload();
  await waitForDatabase(session.page, 180_000);
  await installGestureCounter(session.page);
}

/** An Edit menu role as the menu runs it on its key: on the window's web contents. */
async function editRole(
  session: MemoraSession,
  role: "undo" | "selectAll" | "paste"
): Promise<void> {
  await session.electronApp.evaluate(({ BrowserWindow }, action) => {
    const window = BrowserWindow.getAllWindows().find((each) => !each.isDestroyed());
    if (!window) throw new Error("No window to run the Edit menu's role on");
    window.webContents[action]();
  }, role);
  // The role's input event reaches the page on its next task.
  await session.page.waitForTimeout(50);
}

/** A text over 1 MB, the same on every run: `lecture.txt` repeated. */
function oneMegabyte(lecture: string): string {
  let text = "";
  while (text.length <= 1_000_000) text += `${lecture.trimEnd()}\n\n`;
  return text;
}

/** Writes `html` (and its plain text) to the system clipboard through Electron. */
async function clipboard(session: MemoraSession, html: string, plain: string): Promise<void> {
  await session.electronApp.evaluate(
    ({ clipboard: board }, value) => board.write({ html: value.html, text: value.plain }),
    { html, plain }
  );
}

async function sourceTitles(db: ProfileDb, limit: number): Promise<string[]> {
  const rows = await db.query<{ title: string }>(
    "select title from source_items order by created_at desc limit $1",
    [limit]
  );
  return rows.map((row) => row.title);
}

test("the composer: gestures, undo, paste, links, save-another, the drafts and Repetir", async () => {
  test.setTimeout(15 * 60_000);
  const run = journeysRun();
  const session = await openClone(run, "composer");
  const { page } = session;
  let db: ProfileDb | null = null;
  const cassetteDir = runCassetteDir(run);
  const missesBefore = await cassetteMisses(cassetteDir);
  try {
    await waitForDatabase(page, 180_000);
    await storeOnly(session);
    db = await openProfileDb(session.userDataDir);

    // ⌘⇧N, ⌘↵ = 2.
    await resetGestures(page);
    await page.keyboard.press("Meta+Shift+N");
    await expect(text(page)).toBeFocused();
    await page.keyboard.insertText("Nota do atalho\n\nCorpo.");
    await page.keyboard.press("Meta+Enter");
    await expect(page.locator("h1", { hasText: "Nota do atalho" })).toBeVisible({
      timeout: 60_000
    });
    expect((await readGestures(page)).total).toBe(2);

    // Chevron, "Escrever uma nota", ⌘↵ = 3.
    await resetGestures(page);
    await page.getByRole("button", { name: t("workspace.titleBar.addMore") }).click();
    await page.getByRole("menuitem", { name: t("addFlow.menu.note") }).click();
    await expect(text(page)).toBeFocused();
    await page.keyboard.insertText("Nota do menu");
    await page.keyboard.press("Meta+Enter");
    await expect(page.locator("h1", { hasText: "Nota do menu" })).toBeVisible({ timeout: 60_000 });
    expect((await readGestures(page)).total).toBe(3);

    // ⌘Z after a toolbar action, ⌘B, a continuation and a converted paste.
    await page.keyboard.press("Meta+Shift+N");
    await expect(text(page)).toBeFocused();
    await page.keyboard.insertText("palavra");
    await page.getByRole("button", { name: t("markdown.toolbar.italic") }).click();
    await text(page).focus();
    await editRole(session, "undo");
    await expect(text(page)).toHaveValue("palavra");
    await page.keyboard.press("Meta+B");
    await editRole(session, "undo");
    await expect(text(page)).toHaveValue("palavra");
    await editRole(session, "selectAll");
    await page.keyboard.insertText("- um");
    await page.keyboard.press("Enter");
    await expect(text(page)).toHaveValue("- um\n- ");
    await editRole(session, "undo");
    await expect(text(page)).toHaveValue("- um");

    // Each fixture pasted as HTML, converted; ⌘Z takes the conversion back.
    for (const [file, expected] of [
      ["web-page.html", /#/u],
      ["word.html", /- /u],
      ["google-docs.html", /- /u]
    ] as const) {
      await editRole(session, "selectAll");
      await page.keyboard.press("Backspace");
      const html = await readFile(join(run.repoRoot, fixtures, file), "utf8");
      await clipboard(session, html, "texto simples");
      await editRole(session, "paste");
      await expect(text(page), file).toHaveValue(expected);
      await editRole(session, "undo");
      await expect(text(page), `${file} undone`).toHaveValue("");
    }
    await clipboard(session, "<h1>Título</h1>", "Título");
    await page.keyboard.press("Meta+Shift+V");
    await expect.poll(() => valueOf(page)).toBe("Título");

    // ⌘⇧K inserts a link in the editor; the palette stays closed.
    await editRole(session, "selectAll");
    await page.keyboard.insertText("link");
    await editRole(session, "selectAll");
    await page.keyboard.press("Meta+Shift+K");
    await expect(text(page)).toHaveValue(/^\[link\]\(/u);
    await expect(page.getByRole("dialog", { name: t("palette.label") })).toHaveCount(0);

    // The 1 MB text: the paste and the next keystroke's echo, reported.
    const lecture = oneMegabyte(
      await readFile(join(run.repoRoot, fixtures, "lecture.txt"), "utf8")
    );
    await editRole(session, "selectAll");
    await clipboard(session, "", lecture);
    const pasteStart = Date.now();
    await editRole(session, "paste");
    await expect.poll(async () => (await valueOf(page)).length).toBeGreaterThan(1_000_000);
    const pasteMs = Date.now() - pasteStart;
    // The echo: a pressed key handled and the frame after it painted. A key, not `insertText`: CDP's
    // text insertion costs about 2 s by itself on a 1 MB field (measured 11-22: a pressed key 31 ms,
    // `insertText` 1.9 s, the page's own work 17 ms), and a poll's back-off would add its own wait.
    const echoStart = Date.now();
    await page.keyboard.press("x");
    await page.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
    );
    const echoMs = Date.now() - echoStart;
    expect((await valueOf(page)).endsWith("x")).toBe(true);
    console.log(`[composer] 1 MB paste ${pasteMs} ms, next keystroke ${echoMs} ms`);

    // Save and write another, then the draft across a close and a reopen.
    await editRole(session, "selectAll");
    await page.keyboard.insertText("Primeira da série");
    await page.keyboard.press("Meta+Shift+Enter");
    await expect(page.getByText("Nota salva: “Primeira da série”")).toBeVisible({
      timeout: 60_000
    });
    await expect(text(page)).toHaveValue("");
    // F7 drafts (the owner's request of 11-29): "Salvar rascunho" keeps the draft and closes the panel;
    // a new composer starts empty; one closed with Cmd-W keeps its draft too; the Library lists both
    // above its sources, newest first, and a row continues its draft.
    await page.keyboard.insertText("Rascunho que fica");
    await page.getByRole("button", { name: t("import.composer.keepDraft") }).click();
    await expect(text(page)).toHaveCount(0);
    await page.keyboard.press("Meta+Shift+N");
    await expect(text(page)).toBeFocused();
    await expect(text(page)).toHaveValue("");
    await page.keyboard.insertText("Segundo rascunho");
    await page.waitForTimeout(800);
    await pressShortcut(session, "Meta+W");
    // The menu's Cmd-W reaches the page over IPC after the click returns: the panel is gone first.
    await expect(text(page)).toHaveCount(0);
    await pressShortcut(session, "Meta+3");
    const drafts = page.locator("[data-library-drafts] [data-manual-draft]");
    await expect(drafts, "the Library does not list the two kept drafts").toHaveCount(2, {
      timeout: 30_000
    });
    await expect(drafts.nth(0)).toContainText("Segundo rascunho");
    await expect(drafts.nth(1)).toContainText("Rascunho que fica");
    await drafts.nth(1).click();
    await expect(text(page)).toHaveValue("Rascunho que fica", { timeout: 30_000 });

    // Repetir da anterior: save with tags, ⌘⇧↵, Repetir, Desfazer, Repetir, save.
    await editRole(session, "selectAll");
    await page.keyboard.insertText("Aula 1");
    await page.getByRole("button", { name: new RegExp(t("import.form.details"), "u") }).click();
    await page
      .locator(`[data-field="compose-context"]`)
      .locator("input, textarea")
      .first()
      .fill("Curso de memória");
    await text(page).focus();
    await page.keyboard.press("Meta+Shift+Enter");
    await expect(page.getByText("Nota salva: “Aula 1”")).toBeVisible({ timeout: 60_000 });
    await page.keyboard.insertText("Aula 2");
    const repeat = page.getByRole("button", { name: /^Repetir da anterior/u }).first();
    await repeat.click();
    await page.getByRole("button", { name: t("import.composer.undoRepeatName") }).click();
    await repeat.click();
    await text(page).focus();
    await page.keyboard.press("Meta+Enter");
    await expect(page.locator("h1", { hasText: "Aula 2" })).toBeVisible({ timeout: 60_000 });
    // The second source holds the repeated context, as the first does: their stored descriptors.
    expect(await sourceTitles(db, 2)).toEqual(["Aula 2", "Aula 1"]);
    const withContext = await db.query<{ title: string }>(
      "select title from source_items where title in ('Aula 1', 'Aula 2') and metadata::text like $1 order by title",
      ["%Curso de memória%"]
    );
    expect(withContext.map((row) => row.title)).toEqual(["Aula 1", "Aula 2"]);
    // "Só guardar" asks for no AI call: the cassette gained no miss.
    expect((await cassetteMisses(cassetteDir)).total - missesBefore.total).toBe(0);
  } catch (error) {
    // What the page showed when a step failed, beside the run's report.
    await page
      .screenshot({ path: join(run.evidenceDir, "import-composer-failure.png") })
      .catch(() => undefined);
    throw error;
  } finally {
    await db?.close();
    await session.close();
  }
});
