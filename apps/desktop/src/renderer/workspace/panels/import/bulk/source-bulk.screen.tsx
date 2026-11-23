import { writerFixtures } from "../../../add/add-screen-fixtures";
import { screenLocale } from "../../../screen-locale";
import type { ScreenModule } from "../../../surfaces";
import { FramedSource } from "../../source-screen-frame";
import {
  bookDetail,
  workbenchBookAddress,
  workbenchFixtures
} from "../../source/source-workbench-fixtures";
import { bulkScreenText } from "./bulk-screen-fixtures";
import { BulkSeedContext } from "./BulkPaste";

export const surface = "source-bulk";

const locale = screenLocale();

/**
 * "Colar vários capítulos" on the book in progress (T242, D47 frame 6a): a text with three `#`
 * headings pasted; the preview lists chapters 10, 11 and 12 with their plan titles and pages ("do
 * plano"), the words of each and its opening line; the text before the first heading waits, "Juntar
 * ao capítulo 10". Nothing is created yet. Empty: the book is gone.
 */
const seed = { text: bulkScreenText(locale), open: true };

export const fixtures: ScreenModule["fixtures"] = {
  success: { ...writerFixtures(true), ...workbenchFixtures({ locale }) },
  empty: workbenchFixtures({ locale, gone: true })
};

export function render() {
  return (
    <BulkSeedContext.Provider value={seed}>
      <FramedSource
        surface={surface}
        address={workbenchBookAddress}
        title={bookDetail(locale).title}
      />
    </BulkSeedContext.Provider>
  );
}
