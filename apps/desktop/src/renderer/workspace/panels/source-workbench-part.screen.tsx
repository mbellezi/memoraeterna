import { screenLocale } from "../screen-locale";
import type { ScreenModule } from "../surfaces";
import { FramedSource } from "./source-screen-frame";
import {
  chapterDetail,
  workbenchFixtures,
  workbenchPartAddress
} from "./source/source-workbench-fixtures";

export const surface = "source-workbench-part";

const locale = screenLocale();

/**
 * A chapter's Source page (D47, frame 2a): "Capítulo 7 de <livro>" over the title with "Anterior"
 * and "Próximo" in the book's order (the next is 9: 8 is not written yet), and the book's card in
 * the margin naming the book's one target, "Continuar capítulo 6" N (yesterday's draft). Below
 * 760 px of panel the card folds into a line under the meta line.
 */
export const fixtures: ScreenModule["fixtures"] = {
  success: workbenchFixtures({ locale, draft: true }),
  empty: workbenchFixtures({ locale, gone: true })
};

export function render() {
  return (
    <FramedSource
      surface={surface}
      address={workbenchPartAddress}
      title={chapterDetail(locale).title}
    />
  );
}
