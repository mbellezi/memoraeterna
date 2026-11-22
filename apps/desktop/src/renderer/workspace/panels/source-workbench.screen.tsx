import { screenLocale } from "../screen-locale";
import type { ScreenModule } from "../surfaces";
import { FramedSource } from "./source-screen-frame";
import { OrderSeedContext } from "./source/parts/PartsTab";
import {
  bookDetail,
  chapterId,
  workbenchBookAddress,
  workbenchFixtures
} from "./source/source-workbench-fixtures";

export const surface = "source-workbench";

const locale = screenLocale();

/**
 * A book's Source page as the workbench (D47, frames 1a, 1b, 1d, 1g): 7 of its 12 planned chapters
 * written, chapter 9 generating, chapter 6 waiting as yesterday's draft ("Continuar capítulo 6" N).
 * Empty: a new book with no chapter and no plan. Error: the book reads, its chapters do not. Loading:
 * the book reads, its chapters are still on their way. "Ordenar capítulos" is an interaction state
 * (`--interact order=click:[data-parts-order]`); its stopped batch is the screen's second refusal.
 */
// "Ordenar capítulos" opens as if 7 and 9 had been typed as 8 and 10 ("Salvar ordem" on): the
// screens tool presses keys but types no text. Saving it (`--interact refused=...`) stops at 9.
// Given around this screen's page only, so no other screen sees it.
const typed = { [chapterId(7)]: "8", [chapterId(9)]: "10" };

export const fixtures: ScreenModule["fixtures"] = {
  success: workbenchFixtures({ locale, draft: true, edits: ["ok", "sourceWorkspace.processing"] }),
  empty: workbenchFixtures({ locale, emptyBook: true }),
  // The harness rejects (error) or holds (loading) every call a set does not name.
  error: withoutParts(workbenchFixtures({ locale, parts: "error" })),
  loading: withoutParts(workbenchFixtures({ locale, parts: "pending" }))
};

function withoutParts<T extends Record<string, unknown>>(all: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(all).filter(([name]) => name !== "library.parts")
  ) as Partial<T>;
}

export function render() {
  return (
    <OrderSeedContext.Provider value={typed}>
      <FramedSource
        surface={surface}
        address={workbenchBookAddress}
        title={bookDetail(locale).title}
        workbenchState
      />
    </OrderSeedContext.Provider>
  );
}
