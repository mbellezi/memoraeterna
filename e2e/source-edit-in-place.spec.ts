// Editing a source where it is shown (F6 T241, D47), on a BASE-J clone. Not a gating journey: no
// measurement run runs it; T241 names it with its own `--grep`.
//
// The source is a book made by `createContainerSource`, which runs no stage, and an edit asks for
// no AI call: the harness refuses a miss. The steps:
//   - the book's page, its title with a typo; the `h1` is the title alone, "Renomear" beside it;
//   - gesture 1, "Renomear": the title becomes a field in the `h1`, focused and selected;
//   - the corrected title typed (aside from the gestures), gesture 2, ↵: one save, the `h1` says
//     the new title, the focus is back on "Renomear", and the database holds it;
//   - on "Detalhes", E opens "Editar fonte" in place with the focus on "Título"; Esc on the
//     untouched form closes it and the focus is back on the button. (The old edit address, D47
//     A5, has no live entry: `open-url` takes object addresses only, and no control builds it;
//     its unit tests are `import.panel.test.tsx` and `source/edit/source-edit.dom.test.tsx`.)
import { createTranslator } from "@app/i18n";
import { expect, test, type Page } from "@playwright/test";

import {
  cassetteMisses,
  defaultLocale,
  openClone,
  runCassetteDir,
  waitForDatabase
} from "./support/app.js";
import { openProfileDb, type ProfileDb } from "./support/db.js";
import { journeysRun } from "./support/profile.js";
import { openObject } from "./support/workspace-steps.js";

const t = createTranslator(defaultLocale);
const typo = "Livro com um erro de digitaçao (E2E T241)";
const fixed = "Livro com um erro de digitação (E2E T241)";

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
        language: "pt-BR"
      },
      duplicatePolicy: "version"
    });
    return result.sourceItemId;
  }, typo);
}

test("a title typo fixed where the source is shown, in two gestures", async () => {
  test.setTimeout(10 * 60_000);
  const run = journeysRun();
  const session = await openClone(run, "source-edit-in-place");
  const { page } = session;
  let db: ProfileDb | null = null;
  const cassetteDir = runCassetteDir(run);
  const missesBefore = await cassetteMisses(cassetteDir);
  try {
    await waitForDatabase(page, 180_000);
    db = await openProfileDb(session.userDataDir);
    const bookId = await createBook(page);

    // The book's page: the heading is the title alone; "Renomear" sits beside it.
    await openObject(session, `memora://source/${bookId}`);
    const panel = page.locator('[data-surface="source"][data-panel-top]');
    const heading = panel.getByRole("heading", { level: 1 });
    await expect(heading).toHaveText(typo, { timeout: 60_000 });
    const rename = panel.locator("[data-rename]");

    // Gesture 1: "Renomear". The title is a field in the `h1`, focused, its text selected.
    await rename.click();
    const field = panel.getByRole("textbox", { name: t("sourcePage.rename.field"), exact: true });
    await expect(field).toBeFocused();
    await expect(field).toHaveValue(typo);
    // The typing, aside from the gestures: it replaces the selected title.
    await page.keyboard.insertText(fixed);
    // Gesture 2: ↵ saves it.
    await page.keyboard.press("Enter");
    await expect(heading).toHaveText(fixed, { timeout: 60_000 });
    await expect(rename).toBeFocused();
    await expect(panel.locator("[data-edit-announce]")).toHaveText(t("sourcePage.rename.saved"));
    await expect
      .poll(
        async () =>
          (
            await db!.query<{ title: string }>(`select title from source_items where id = $1`, [
              bookId
            ])
          )[0]?.title,
        { timeout: 60_000 }
      )
      .toBe(fixed);

    // "Detalhes", then E: "Editar fonte" opens the form in place, the focus on "Título".
    await panel.locator('[role="tab"][data-tab="details"]').click();
    await page.keyboard.press("e");
    const title = panel.getByLabel(t("import.metadataFields.title"), { exact: true });
    await expect(title).toBeFocused({ timeout: 60_000 });
    await expect(title).toHaveValue(fixed);
    // Esc on the untouched form closes it, the focus back on "Editar fonte".
    await page.keyboard.press("Escape");
    await expect(panel.locator("[data-edit-form]")).toHaveCount(0);
    await expect(panel.getByRole("button", { name: t("sourcePage.edit") })).toBeFocused();

    expect(
      (await cassetteMisses(cassetteDir)).total - missesBefore.total,
      "an edit asked for an AI call the cassette does not hold"
    ).toBe(0);
  } catch (error) {
    await page
      .screenshot({ path: `${run.evidenceDir}/source-edit-in-place-failure.png` })
      .catch(() => undefined);
    throw error;
  } finally {
    await db?.close();
    await session.close();
  }
});
