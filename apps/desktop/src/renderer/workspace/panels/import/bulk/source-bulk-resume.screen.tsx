import { writerFixtures } from "../../../add/add-screen-fixtures";
import { screenLocale } from "../../../screen-locale";
import type { ScreenModule } from "../../../surfaces";
import { FramedSource } from "../../source-screen-frame";
import {
  bookDetail,
  chapterId,
  workbenchBookAddress,
  workbenchFixtures
} from "../../source/source-workbench-fixtures";
import { bulkScreenText } from "./bulk-screen-fixtures";
import { BulkSeedContext, type BulkSeed } from "./BulkPaste";

export const surface = "source-bulk-resume";

const locale = screenLocale();

/**
 * The same paste after a partial failure (T242, D47 frame 6b): chapters 10 and 11 saved, 12 not;
 * the kicker says "2 de 3 capítulos salvos · falta o 12", the status line says why, every row stays
 * where it was, and "Tentar de novo" (⌘↵) sends only chapter 12. Empty: the book is gone.
 */
const seed: BulkSeed = {
  text: bulkScreenText(locale),
  open: true,
  statuses: {
    0: { kind: "saved", id: chapterId(10), existing: false },
    1: { kind: "saved", id: chapterId(11), existing: false },
    2: { kind: "failed", reason: "errors.common.timeout" }
  }
};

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
