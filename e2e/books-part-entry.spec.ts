// The repeated act (F6 T239, D47): a part written from its book, on a BASE-J clone. Not a gating
// journey: no measurement run runs it; T239 names it with its own `--grep` by day, twice.
//
// Every save is in "Só guardar" (`import_only`), and the book is made by `createContainerSource`,
// which runs no stage: no AI request is made, and the harness refuses a miss. The steps:
//   - ⌘⌥N with no recent container says so on the status line and opens nothing;
//   - the book remembered as recent, ⌘⌥N opens its part composer on chapter 1, its planned title
//     beside it, the book's language and authors inherited;
//   - ⌘⇧↵ saves chapter 1 and keeps the book: the status line, chapter 2 next, an empty text;
//   - ⌘↵ saves chapter 2 and lands on the book, with the announcement;
//   - Add's "Continuar" names the book with ⌘⌥N and `aria-keyshortcuts`, and reopens its composer;
//   - the two chapters are the book's parts in the database, numbered 1 and 2.
//
// Keys: ⌘⌥N, ⌘↵ and ⌘⇧↵ are page keys read in the renderer (`rules/frontend.md`), pressed as keys;
// a menu accelerator would go through `pressShortcut` (`support/shortcuts.ts`), and none is used.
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
import { journeysRun } from "./support/profile.js";

const t = createTranslator(defaultLocale);
const bookTitle = "Livro do ato repetido (E2E T239)";
const text = (page: Page) => page.locator(`[data-field="compose-text"]`);
const number = (page: Page) => page.locator(`[data-field="part-number"]`);
// Window-storage keys, spelled as the renderer spells them (`composer/recents.ts`).
const recentKey = `memora.workbench.recent.v${1}`;

/** "Só guardar" before the composer opens: Add's mode, read when the window loads. */
async function storeOnly(session: MemoraSession): Promise<void> {
  await session.page.evaluate((recent) => {
    localStorage.setItem("memora.add.importMode", "storeOnly");
    localStorage.removeItem(recent);
    localStorage.removeItem("memora.import.draft");
  }, recentKey);
  await session.page.reload();
  await waitForDatabase(session.page, 180_000);
}

/** The book, made as Add's composer makes a container with no text: no stage runs. */
async function createBook(page: Page): Promise<string> {
  return page.evaluate(async (title) => {
    // The preload's bridge, typed here as far as this call needs it.
    const app = (
      window as unknown as {
        app: {
          ingestion: {
            createContainerSource(input: unknown): Promise<{ sourceItemId: string }>;
          };
        };
      }
    ).app;
    const result = await app.ingestion.createContainerSource({
      descriptor: {
        type: "Book",
        title,
        creators: [{ name: "Autora de Teste", role: "author" }],
        language: "pt-BR",
        tableOfContents: [
          { number: "1", title: "O começo" },
          { number: "2", title: "O meio" },
          { number: "3", title: "O fim" }
        ]
      },
      duplicatePolicy: "version"
    });
    return result.sourceItemId;
  }, bookTitle);
}

test("the repeated act: a part written from its book", async () => {
  test.setTimeout(10 * 60_000);
  const run = journeysRun();
  const session = await openClone(run, "books-part-entry");
  const { page } = session;
  let db: ProfileDb | null = null;
  const cassetteDir = runCassetteDir(run);
  const missesBefore = await cassetteMisses(cassetteDir);
  try {
    await waitForDatabase(page, 180_000);
    await storeOnly(session);
    db = await openProfileDb(session.userDataDir);

    // ⌘⌥N with no recent container: the status line, nothing opened.
    await page.keyboard.press("Meta+Alt+KeyN");
    await expect(page.locator("[data-workbench-status]")).toHaveText(
      t("addFlow.continue.noRecent")
    );
    await expect(text(page)).toHaveCount(0);

    // The book, remembered as the composer remembers a container it wrote to.
    const bookId = await createBook(page);
    await page.evaluate(
      ({ id, title, key }) =>
        localStorage.setItem(
          key,
          JSON.stringify({
            v: 1,
            items: [{ id, title, type: "Book", at: new Date().toISOString() }]
          })
        ),
      { id: bookId, title: bookTitle, key: recentKey }
    );
    await page.reload();
    await waitForDatabase(page, 180_000);

    // ⌘⌥N: chapter 1, its planned title, the book's details inherited.
    await page.keyboard.press("Meta+Alt+KeyN");
    await expect(text(page)).toBeFocused({ timeout: 60_000 });
    await expect(number(page)).toHaveValue("1");
    await expect(page.locator(`[data-field="compose-title"]`)).toHaveValue("O começo");
    await expect(page.getByText(t("import.part.inherited.Book"), { exact: false })).toBeVisible();

    // ⌘⇧↵: chapter 1 saved, the book kept, chapter 2 next.
    await page.keyboard.insertText("# O começo\n\nO primeiro capítulo, escrito à mão.");
    await page.keyboard.press("Meta+Shift+Enter");
    await expect(
      page.getByText(t("import.part.saved.chapters", { values: { number: "1" } }))
    ).toBeVisible({ timeout: 60_000 });
    await expect(number(page)).toHaveValue("2");
    await expect(page.locator(`[data-field="compose-title"]`)).toHaveValue("O meio");
    await expect(text(page)).toHaveValue("");

    // ⌘↵: chapter 2 saved, back on the book, announced.
    await page.keyboard.insertText("# O meio\n\nO segundo capítulo.");
    await page.keyboard.press("Meta+Enter");
    await expect(page.locator("h1", { hasText: bookTitle })).toBeVisible({ timeout: 60_000 });
    await expect(page.locator("[data-workbench-announcement]")).toContainText(
      /Capítulo 2 salv|Chapter 2 saved/u
    );
    await expect(text(page)).toHaveCount(0);

    // Add's "Continuar": the book with ⌘⌥N, and its composer again (chapter 3).
    await page.getByRole("button", { name: t("workspace.titleBar.addMore") }).click();
    const row = page.locator(`[data-add-continue="${bookId}"]`);
    await expect(row).toBeVisible();
    await expect(row).toHaveAttribute("aria-keyshortcuts", "Meta+Alt+N");
    await expect(row).toContainText("⌘⌥N");
    await row.click();
    await expect(number(page)).toHaveValue("3", { timeout: 60_000 });
    await expect(page.locator(`[data-field="compose-title"]`)).toHaveValue("O fim");

    // The two chapters are the book's parts, numbered 1 and 2, with no AI call made.
    const parts = await db.query<{ title: string; number: string | null }>(
      `select title, metadata #>> '{descriptor,chapterNumber}' as number from source_items
        where parent_source_item_id = $1 order by created_at`,
      [bookId]
    );
    expect(parts).toEqual([
      { title: "O começo", number: "1" },
      { title: "O meio", number: "2" }
    ]);
    expect((await cassetteMisses(cassetteDir)).total - missesBefore.total).toBe(0);
  } catch (error) {
    await page
      .screenshot({ path: `${run.evidenceDir}/books-part-entry-failure.png` })
      .catch(() => undefined);
    throw error;
  } finally {
    await db?.close();
    await session.close();
  }
});
