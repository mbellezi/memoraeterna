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
//   - the 1 MB text pasted, and the next keystroke's echo, reported (calibrated, no bar yet);
//   - save and write another; the draft restored after the panel closes and reopens;
//   - one "Repetir da anterior" step: save, ⌘⇧↵, Repetir, Desfazer, Repetir, save: the second source
//     holds the values.
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { createTranslator } from "@app/i18n";
import { expect, test, type Page } from "@playwright/test";

import { defaultLocale, openClone, waitForDatabase, type MemoraSession } from "./support/app.js";
import { openProfileDb, type ProfileDb } from "./support/db.js";
import { installGestureCounter, readGestures, resetGestures } from "./support/gestures.js";
import { journeysRun } from "./support/profile.js";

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
const text = (page: Page) => page.locator("#compose-text");
const valueOf = (page: Page) => text(page).inputValue();

/** "Só guardar" before the composer opens: Add's mode, read when the window loads. */
async function storeOnly(session: MemoraSession): Promise<void> {
  await session.page.evaluate(() => localStorage.setItem("memora.add.importMode", "storeOnly"));
  await session.page.reload();
  await waitForDatabase(session.page, 180_000);
  await installGestureCounter(session.page);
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

test("the composer: gestures, undo, paste, links, save-another, the draft and Repetir", async () => {
  test.setTimeout(15 * 60_000);
  const run = journeysRun();
  const session = await openClone(run, "composer");
  const { page } = session;
  let db: ProfileDb | null = null;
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
    await page.keyboard.insertText("palavra");
    await page.getByRole("button", { name: t("markdown.toolbar.italic") }).click();
    await text(page).focus();
    await page.keyboard.press("Meta+Z");
    expect(await valueOf(page)).toBe("palavra");
    await page.keyboard.press("Meta+B");
    await page.keyboard.press("Meta+Z");
    expect(await valueOf(page)).toBe("palavra");
    await page.keyboard.press("Meta+A");
    await page.keyboard.insertText("- um");
    await page.keyboard.press("Enter");
    expect(await valueOf(page)).toBe("- um\n- ");
    await page.keyboard.press("Meta+Z");
    expect(await valueOf(page)).toBe("- um");

    // Each fixture pasted as HTML, converted; ⌘Z takes the conversion back.
    for (const [file, expected] of [
      ["web-page.html", "#"],
      ["word.html", "- "],
      ["google-docs.html", "- "]
    ] as const) {
      await page.keyboard.press("Meta+A");
      await page.keyboard.press("Backspace");
      const html = await readFile(join(run.repoRoot, fixtures, file), "utf8");
      await clipboard(session, html, "texto simples");
      await page.keyboard.press("Meta+V");
      expect(await valueOf(page), file).toContain(expected);
      await page.keyboard.press("Meta+Z");
      expect(await valueOf(page), `${file} undone`).toBe("");
    }
    await clipboard(session, "<h1>Título</h1>", "Título");
    await page.keyboard.press("Meta+Shift+V");
    await expect.poll(() => valueOf(page)).toBe("Título");

    // ⌘⇧K inserts a link in the editor; the palette stays closed.
    await page.keyboard.press("Meta+A");
    await page.keyboard.insertText("link");
    await page.keyboard.press("Meta+A");
    await page.keyboard.press("Meta+Shift+K");
    expect(await valueOf(page)).toMatch(/^\[link\]\(/u);
    await expect(page.getByRole("dialog", { name: t("palette.label") })).toHaveCount(0);

    // The 1 MB text: the paste and the next keystroke's echo, reported.
    const lecture = await readFile(join(run.repoRoot, fixtures, "lecture.txt"), "utf8");
    await page.keyboard.press("Meta+A");
    await clipboard(session, "", lecture);
    const pasteStart = Date.now();
    await page.keyboard.press("Meta+V");
    await expect.poll(async () => (await valueOf(page)).length).toBeGreaterThan(1_000_000);
    const pasteMs = Date.now() - pasteStart;
    const echoStart = Date.now();
    await page.keyboard.insertText("x");
    await expect.poll(async () => (await valueOf(page)).endsWith("x")).toBe(true);
    console.log(`[composer] 1 MB paste ${pasteMs} ms, next keystroke ${Date.now() - echoStart} ms`);

    // Save and write another, then the draft across a close and a reopen.
    await page.keyboard.press("Meta+A");
    await page.keyboard.insertText("Primeira da série");
    await page.keyboard.press("Meta+Shift+Enter");
    await expect(page.getByText("Nota salva: “Primeira da série”")).toBeVisible({
      timeout: 60_000
    });
    expect(await valueOf(page)).toBe("");
    await page.keyboard.insertText("Rascunho que fica");
    await page.waitForTimeout(800);
    await page.keyboard.press("Meta+W");
    await page.keyboard.press("Meta+Shift+N");
    await expect(page.getByText(t("import.composer.draftRestored"))).toBeVisible();
    expect(await valueOf(page)).toBe("Rascunho que fica");

    // Repetir da anterior: save with tags, ⌘⇧↵, Repetir, Desfazer, Repetir, save.
    await page.keyboard.press("Meta+A");
    await page.keyboard.insertText("Aula 1");
    await page.getByRole("button", { name: new RegExp(t("import.form.details"), "u") }).click();
    await page.locator("#compose-context").fill("Curso de memória");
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
    // The second source holds the repeated context: its page shows it.
    await expect(page.getByText("Curso de memória").first()).toBeVisible();
    expect(await sourceTitles(db, 2)).toEqual(["Aula 2", "Aula 1"]);
  } finally {
    await db?.close();
    await session.close();
  }
});
