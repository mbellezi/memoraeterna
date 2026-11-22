import { screenLocale } from "../screen-locale";
import type { ScreenModule } from "../surfaces";
import { FramedSource } from "./source-screen-frame";
import {
  bookDetail,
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
export const fixtures: ScreenModule["fixtures"] = {
  success: workbenchFixtures({ locale, draft: true, edits: ["ok", "sourceWorkspace.processing"] }),
  empty: workbenchFixtures({ locale, emptyBook: true }),
  error: (() => {
    const all = workbenchFixtures({ locale, parts: "error" });
    const { ["library.parts"]: _parts, ...rest } = all;
    return rest;
  })(),
  loading: (() => {
    const all = workbenchFixtures({ locale, parts: "pending" });
    const { ["library.parts"]: _parts, ...rest } = all;
    return rest;
  })()
};

export function render() {
  return (
    <FramedSource
      surface={surface}
      address={workbenchBookAddress}
      title={bookDetail(locale).title}
      workbenchState
    />
  );
}
