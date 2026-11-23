// The contents plan, many parts at once and the container entry (F6 T242, D47), on a BASE-J clone.
// Not a gating journey: no measurement run runs it; T242 names it with its own `--grep` by day.
//
// Every save is in "Só guardar" (`import_only`) and the catalogue lookup is switched off first, so
// nothing leaves the Mac: the book is made by `createContainerSource` (no stage runs), the plan by
// one `editSource`, the parts by `createManual` with the import-only plan. The steps:
//   - a new book in 3 gestures: Add's chevron, "Novo livro, revista ou artigo…", ⌘↵ (typing the
//     title is no gesture, `support/gestures.ts`); the page lands on its parts, "Escrever capítulo
//     1" focused;
//   - contents to planned rows in 3: "Planejar pelo sumário", the paste (the Edit menu's role, as
//     ⌘V runs it), ⌘↵; the book's descriptor holds the plan, no part is made;
//   - "Colar vários capítulos": two `#` chapters pasted, ⌘↵ makes chapters 1 and 2 under the book,
//     with the plan's titles; nothing else is created.
//
// Keys: ⌘↵ is a page key (`rules/frontend.md`), pressed; the paste is the Edit menu's role on the
// window's web contents (`editRole` in `import-composer.spec.ts`), since an injected ⌘V never
// reaches the native menu (`support/shortcuts.ts`).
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

const t = createTranslator(defaultLocale);
const bookTitle = "Livro planejado (E2E T242)";

const contents = [
  "Prefácio .......... 9",
  "1. O começo .......... 11–20",
  "2. O meio .......... 21–40",
  "3. O fim .......... 41"
].join("\n");

const chapters = [
  "# O começo",
  "",
  "O primeiro capítulo, colado com os outros.",
  "",
  "# O meio",
  "",
  "O segundo capítulo."
].join("\n");

/** "Só guardar" and the lookup off before the window loads: nothing leaves the Mac. */
async function quiet(session: MemoraSession): Promise<void> {
  await session.page.evaluate(async () => {
    localStorage.setItem("memora.add.importMode", "storeOnly");
    localStorage.removeItem("memora.import.draft");
    const app = (
      window as unknown as {
        app: { settings: { updateApp(input: unknown): Promise<unknown> } };
      }
    ).app;
    await app.settings.updateApp({ metadataEnrichmentEnabled: false });
  });
  await session.page.reload();
  await waitForDatabase(session.page, 180_000);
  await installGestureCounter(session.page);
}

/** Puts `text` on the clipboard and pastes it as the Edit menu does (⌘V). */
async function paste(session: MemoraSession, text: string): Promise<void> {
  await session.electronApp.evaluate(({ clipboard, BrowserWindow }, value) => {
    clipboard.writeText(value);
    const window = BrowserWindow.getAllWindows().find((each) => !each.isDestroyed());
    if (!window) throw new Error("No window to paste into");
    window.webContents.paste();
  }, text);
}

const parts = (page: Page) => page.locator("[data-parts-list], [data-parts-empty]").first();

test("a book from the entry, its plan from the contents and two chapters pasted at once", async () => {
  test.setTimeout(10 * 60_000);
  const run = journeysRun();
  const session = await openClone(run, "books-plan-bulk");
  const { page } = session;
  let db: ProfileDb | null = null;
  const cassetteDir = runCassetteDir(run);
  const missesBefore = await cassetteMisses(cassetteDir);
  try {
    await waitForDatabase(page, 180_000);
    await quiet(session);
    db = await openProfileDb(session.userDataDir);

    // A new book: chevron, "Novo livro, revista ou artigo…", ⌘↵ = 3.
    await resetGestures(page);
    await page.getByRole("button", { name: t("workspace.titleBar.addMore") }).click();
    await page.getByRole("menuitem", { name: t("import.container.addMenu") }).click();
    const entry = page.locator(`[data-field="catalogue-entry"]`);
    await expect(entry).toBeFocused({ timeout: 60_000 });
    await page.keyboard.insertText(bookTitle);
    await page.keyboard.press("Meta+Enter");
    await expect(page.locator("h1", { hasText: bookTitle })).toBeVisible({ timeout: 60_000 });
    await expect(page.locator("[data-part-write]").first()).toBeFocused({ timeout: 30_000 });
    expect((await readGestures(page)).total).toBe(3);
    const [book] = await db.query<{ id: string; type: string }>(
      `select id, type from source_items where title = $1 and parent_source_item_id is null`,
      [bookTitle]
    );
    expect(book?.type).toBe("Book");

    // Its plan: "Planejar pelo sumário", the paste, ⌘↵ = 3 (the paste counted as its ⌘V).
    await resetGestures(page);
    await parts(page).locator("[data-plan-open]").click();
    await expect(page.locator("[data-plan-text]")).toBeFocused();
    await paste(session, contents);
    await expect(page.locator("[data-planner]")).toHaveAttribute("data-planner", "preview");
    await page.keyboard.press("Meta+Enter");
    await expect(page.locator("[data-workbench-notice]")).toBeVisible({ timeout: 30_000 });
    await expect(page.locator("[data-planned-row]")).toHaveCount(3);
    expect((await readGestures(page)).total + 1).toBe(3);
    const [plan] = await db.query<{ plan: unknown }>(
      `select metadata #> '{descriptor,tableOfContents}' as plan from source_items where id = $1`,
      [book!.id]
    );
    expect(plan?.plan).toEqual([
      { number: "1", title: "O começo", pages: { start: "11", end: "20" } },
      { number: "2", title: "O meio", pages: { start: "21", end: "40" } },
      { number: "3", title: "O fim", pages: { start: "41" } }
    ]);

    // Two chapters at once: "Colar vários capítulos", the paste, ⌘↵.
    await parts(page).locator("[data-bulk-open]").click();
    await expect(page.locator("[data-bulk-text]")).toBeFocused();
    await paste(session, chapters);
    await expect(page.locator("[data-bulk-row]")).toHaveCount(2);
    // "Criar" waits for the duplicate check of the pasted rows (T242 L4b).
    await expect(page.locator("[data-bulk-checking]")).toHaveCount(0, { timeout: 30_000 });
    await page.keyboard.press("Meta+Enter");
    await expect(page.locator("[data-workbench-notice]")).toBeVisible({ timeout: 60_000 });
    const made = await db.query<{ title: string; number: string | null }>(
      `select title, metadata #>> '{descriptor,chapterNumber}' as number from source_items
        where parent_source_item_id = $1 order by created_at`,
      [book!.id]
    );
    expect(made).toEqual([
      { title: "O começo", number: "1" },
      { title: "O meio", number: "2" }
    ]);
    expect((await cassetteMisses(cassetteDir)).total - missesBefore.total).toBe(0);
  } catch (error) {
    await page
      .screenshot({ path: `${run.evidenceDir}/books-plan-bulk-failure.png` })
      .catch(() => undefined);
    throw error;
  } finally {
    await db?.close();
    await session.close();
  }
});
