import { writerFixtures } from "../../../add/add-screen-fixtures";
import { screenLocale } from "../../../screen-locale";
import type { ScreenModule } from "../../../surfaces";
import { FramedSource, useModeSeed } from "../../source-screen-frame";
import {
  bookDetail,
  chapterId,
  workbenchBookAddress,
  workbenchFixtures
} from "../../source/source-workbench-fixtures";
import { bulkFlagsText, flagsLibraryMark, flagsWrittenText } from "./bulk-screen-fixtures";
import type { DuplicateCheckApi } from "./bulk-model";
import { BulkSeedContext, type BulkSeed } from "./BulkPaste";

export const surface = "source-bulk-flags";

const locale = screenLocale();

/**
 * The rows "Colar vários capítulos" flags before anything is created (T242 H5). Success: a heading
 * on chapter 7, which a written chapter holds (its number field open, "Criar" waiting); a chapter
 * whose text is already in the Library ("Este texto já está na Biblioteca: “A seta do tempo”, em
 * “Uma breve história do tempo”", "Criar aqui mesmo assim" chosen, "Não criar" beside it); two
 * "Interlúdio" with two texts, each marked "mesmo título de outra linha", neither blocked; the
 * unnumbered headings say "próximo número livre". Empty: two chapters the book already has pasted
 * again: each row says it is in the book, nothing to create or decide.
 */
const flagged: BulkSeed = { text: bulkFlagsText(locale), open: true };
const clean: BulkSeed = { text: flagsWrittenText(locale), open: true };

const arrowTitle = locale.startsWith("pt") ? "A seta do tempo" : "The Arrow of Time";
// Main's content check, as the preview asks it (K1c): only the second row's text is in the Library.
const libraryCheck: (
  input: Parameters<DuplicateCheckApi["ingestion"]["findDuplicate"]>[0]
) => { id: string; title: string; type: "BookChapter" } | null = ({ content }) =>
  content?.includes(flagsLibraryMark)
    ? { id: chapterId(9), title: arrowTitle, type: "BookChapter" }
    : null;

export const fixtures: ScreenModule["fixtures"] = {
  success: {
    ...writerFixtures(true),
    ...workbenchFixtures({ locale }),
    "ingestion.findDuplicate": libraryCheck,
    "screens.seed": flagged
  },
  empty: {
    ...writerFixtures(true),
    ...workbenchFixtures({ locale }),
    "ingestion.findDuplicate": null,
    "screens.seed": clean
  }
};

function SeededPaste() {
  const seed = useModeSeed<BulkSeed>();
  return (
    <BulkSeedContext.Provider value={seed}>
      <FramedSource
        surface={surface}
        address={workbenchBookAddress}
        title={bookDetail(locale).title}
        workbenchState
      />
    </BulkSeedContext.Provider>
  );
}

export function render() {
  return <SeededPaste />;
}
