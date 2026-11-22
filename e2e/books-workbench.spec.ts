// The book's page is the workbench (F6 T240, D47), on a BASE-J clone. Not a gating journey: no
// measurement run runs it; T240 names it with its own `--grep`, twice.
//
// Every save is in "Só guardar" (`import_only`), and the book is made by `createContainerSource`,
// which runs no stage: no AI request is made, and the harness refuses a miss. The steps:
//   - the book's page opens on "Capítulos", its plan's three chapters planned, none written;
//   - chapter 1 from the page in two gestures, the typing aside: "Escrever capítulo 1", then ⌘↵;
//     the page lists it and the focus lands on its row;
//   - later (the window reloaded, no recent container, no draft), the book's page again: N writes
//     chapter 2, ⌘↵ saves it, and it is a part of that book, numbered 2, its row focused;
//   - the two chapters are the book's parts in the database, with no AI call made.
//
// Keys: N and ⌘↵ are page keys read in the renderer (`rules/frontend.md`), pressed as keys; a menu
// accelerator would go through `pressShortcut` (`support/shortcuts.ts`), and none is used.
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
import { openObject } from "./support/workspace-steps.js";

const t = createTranslator(defaultLocale);
const bookTitle = "Livro da bancada (E2E T240)";
const text = (page: Page) => page.locator(`[data-field="compose-text"]`);
const number = (page: Page) => page.locator(`[data-field="part-number"]`);
const write = (page: Page) => page.locator("[data-part-write]");
// Window-storage keys, spelled as the renderer spells them (`composer/recents.ts`, `draft-store.ts`).
const recentKey = `memora.workbench.recent.v${1}`;
const draftKey = "memora.import.draft";
/** The element that holds the focus: one, whatever panels show the same book. */
const focused = (page: Page) => page.locator(":focus");

/** "Só guardar", no recent container and no draft: Add's mode is read when the window loads. */
async function storeOnly(session: MemoraSession): Promise<void> {
  await session.page.evaluate(
    ({ recent, draft }) => {
      localStorage.setItem("memora.add.importMode", "storeOnly");
      localStorage.removeItem(recent);
      localStorage.removeItem(draft);
    },
    { recent: recentKey, draft: draftKey }
  );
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

type PartRow = { id: string; title: string; number: string | null };

async function partsOf(db: ProfileDb, bookId: string): Promise<PartRow[]> {
  return db.query<PartRow>(
    `select id::text as id, title, metadata #>> '{descriptor,chapterNumber}' as number
       from source_items where parent_source_item_id = $1 order by created_at`,
    [bookId]
  );
}

test("the book's page is the workbench: chapter N from the page", async () => {
  test.setTimeout(10 * 60_000);
  const run = journeysRun();
  const session = await openClone(run, "books-workbench");
  const { page } = session;
  let db: ProfileDb | null = null;
  const cassetteDir = runCassetteDir(run);
  const missesBefore = await cassetteMisses(cassetteDir);
  try {
    await waitForDatabase(page, 180_000);
    await storeOnly(session);
    db = await openProfileDb(session.userDataDir);
    const bookId = await createBook(page);

    // The book's page: "Capítulos" first (the book has no text of its own), nothing written yet.
    await openObject(session, `memora://source/${bookId}`);
    await expect(page.locator("h1", { hasText: bookTitle })).toBeVisible({ timeout: 60_000 });
    await expect(page.locator('[data-tab="parts"][aria-selected="true"]')).toBeVisible();
    // The plan's three chapters, planned; none written (a book with no plan would say it is empty).
    await expect(page.locator("[data-planned-row]")).toHaveCount(3);
    await expect(page.locator("[data-part-row]")).toHaveCount(0);
    await expect(write(page).first()).toHaveAttribute("aria-keyshortcuts", "N");
    await expect(write(page).first()).toContainText(
      t("sourcePage.parts.write.chapters", { values: { number: "1" } })
    );

    // Gesture 1: "Escrever capítulo 1". The composer opens on chapter 1, its planned title beside.
    await write(page).first().click();
    await expect(text(page)).toBeFocused({ timeout: 60_000 });
    await expect(number(page)).toHaveValue("1");
    await expect(page.locator(`[data-field="compose-title"]`)).toHaveValue("O começo");
    // The typing, aside from the gestures.
    await page.keyboard.insertText(
      "# O começo\n\nO primeiro capítulo, escrito da página do livro."
    );
    // Gesture 2: ⌘↵ saves it and lands on the book; the row is there and holds the focus.
    await page.keyboard.press("Meta+Enter");
    await expect(page.locator("h1", { hasText: bookTitle })).toBeVisible({ timeout: 60_000 });
    await expect.poll(async () => (await partsOf(db!, bookId)).length, { timeout: 60_000 }).toBe(1);
    const [first] = await partsOf(db, bookId);
    await expect(focused(page)).toHaveAttribute("data-part-row", first!.id, { timeout: 10_000 });
    await expect(page.locator('[data-planned-row][data-next=""]').first()).toContainText("O meio");

    // Later: the window reloaded, no recent container and no draft. The book's page again.
    await storeOnly(session);
    await openObject(session, `memora://source/${bookId}`);
    const row = page.locator(`[data-part-row="${first!.id}"]`).first();
    await expect(row).toBeVisible({ timeout: 60_000 });
    // Named in full: number, title, state (stored, or queued while its run has not started).
    await expect(row).toHaveAttribute("aria-label", /^Capítulo 1, O começo, /u);
    await expect(write(page).first()).toContainText(
      t("sourcePage.parts.write.chapters", { values: { number: "2" } })
    );

    // N, with the focus in the page (on its first row): chapter 2's composer.
    await row.focus();
    await page.keyboard.press("n");
    await expect(text(page)).toBeFocused({ timeout: 60_000 });
    await expect(number(page)).toHaveValue("2");
    await expect(page.locator(`[data-field="compose-title"]`)).toHaveValue("O meio");
    await page.keyboard.insertText("# O meio\n\nO segundo capítulo, meses depois.");
    await page.keyboard.press("Meta+Enter");
    await expect(page.locator("h1", { hasText: bookTitle })).toBeVisible({ timeout: 60_000 });
    await expect.poll(async () => (await partsOf(db!, bookId)).length, { timeout: 60_000 }).toBe(2);
    const parts = await partsOf(db, bookId);
    await expect(focused(page)).toHaveAttribute("data-part-row", parts[1]!.id, { timeout: 10_000 });

    // The two chapters are the book's parts, numbered 1 and 2, with no AI call made.
    expect(parts.map(({ title, number }) => ({ title, number }))).toEqual([
      { title: "O começo", number: "1" },
      { title: "O meio", number: "2" }
    ]);
    expect((await cassetteMisses(cassetteDir)).total - missesBefore.total).toBe(0);
  } catch (error) {
    await page
      .screenshot({ path: `${run.evidenceDir}/books-workbench-failure.png` })
      .catch(() => undefined);
    throw error;
  } finally {
    await db?.close();
    await session.close();
  }
});
