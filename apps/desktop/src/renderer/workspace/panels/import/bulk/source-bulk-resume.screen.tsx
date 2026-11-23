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
import { bulkScreenText } from "./bulk-screen-fixtures";
import { BulkSeedContext, type BulkSeed } from "./BulkPaste";

export const surface = "source-bulk-resume";

const locale = screenLocale();

/**
 * The moments after "Criar" or before it can start (T242, D47 frame 6b; G5). Success: the same paste
 * after a partial failure: chapters 10 and 11 saved, 12 not; the kicker says "2 de 3 capítulos
 * salvos · falta o 12", the status line says why, every row stays where it was with its number,
 * the line under it says what "Tentar de novo" creates and what "Fechar" keeps, and "Descartar esta
 * colagem" replaces "Colar de novo". Empty: a paste with no heading to cut at: no part is read, and
 * the status says so.
 */
const partial: BulkSeed = {
  text: bulkScreenText(locale),
  open: true,
  statuses: {
    0: { kind: "saved", id: chapterId(10) },
    1: { kind: "saved", id: chapterId(11) },
    2: { kind: "failed", reason: "errors.common.timeout" }
  }
};
const unread: BulkSeed = {
  text: locale.startsWith("pt")
    ? "Notas soltas da leitura, sem títulos: o capítulo sobre buracos de minhoca e o da unificação."
    : "Loose reading notes, with no headings: the chapter on wormholes and the one on unification.",
  open: true
};

export const fixtures: ScreenModule["fixtures"] = {
  success: {
    ...writerFixtures(true),
    // W1: chapters 10 and 11 were saved: the book's parts read (refreshed after the save, PartsTab's
    // `onSaved`) answers them, so the page says 9 of 12 written.
    ...workbenchFixtures({ locale, alsoWritten: [10, 11] }),
    "ingestion.findDuplicate": null,
    "screens.seed": partial
  },
  empty: {
    ...writerFixtures(true),
    ...workbenchFixtures({ locale }),
    "ingestion.findDuplicate": null,
    "screens.seed": unread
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
