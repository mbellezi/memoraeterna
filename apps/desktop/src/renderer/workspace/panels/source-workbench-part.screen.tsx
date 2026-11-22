import { screenLocale } from "../screen-locale";
import type { ScreenModule } from "../surfaces";
import { FramedSource } from "./source-screen-frame";
import { workbenchPartFixtures } from "./source/source-workbench-part-fixtures";
import { chapterDetail, workbenchLastAddress } from "./source/source-workbench-fixtures";

export const surface = "source-workbench-part";

const locale = screenLocale();

/**
 * A chapter's Source page (D47, frame 2a): the last written one, "Capítulo 9 de <livro>" over the
 * title with "Anterior" (7: 8 is not written yet) and "Próximo" unavailable, and the book's card in
 * the margin naming the book's one target, "Continuar rascunho do capítulo 6" N (yesterday's
 * draft). Below 760 px of panel the card folds into a line under the meta line.
 */
export const fixtures: ScreenModule["fixtures"] = workbenchPartFixtures(locale);

export function render() {
  return (
    <FramedSource
      surface={surface}
      address={workbenchLastAddress}
      title={chapterDetail(locale, Date.now(), 9).title}
    />
  );
}
