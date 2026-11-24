import { useEffect, useState } from "react";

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
import { bulkResumeRepeatText, bulkScreenText } from "./bulk-screen-fixtures";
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

/**
 * The screen's `reinclude` state (T243 V3), a key so no control of the screen's own is ever in a
 * capture: Control+Alt+R mounts a paste whose second "Notas de leitura" was saved and whose last
 * chapter was not; the first copy, taken back after the attempt, is a repeat of the saved one, with
 * the ordinary choice.
 */
const reinclude: BulkSeed = {
  text: bulkResumeRepeatText(locale),
  open: true,
  statuses: {
    1: { kind: "saved", id: "00000000-0000-4000-8000-00000000a3b1" },
    2: { kind: "failed", reason: "errors.common.timeout" }
  }
};

function useReinclude(): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey && event.altKey && event.code === "KeyR") setOn(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return on;
}

function SeededPaste() {
  const modeSeed = useModeSeed<BulkSeed>();
  const on = useReinclude();
  const seed = on && modeSeed?.statuses ? reinclude : modeSeed;
  return (
    <BulkSeedContext.Provider value={seed} key={on ? "reinclude" : "seed"}>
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
