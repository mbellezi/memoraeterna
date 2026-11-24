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
import {
  bulkFlagsRepeatText,
  bulkFlagsText,
  bulkFlagsThreeText,
  flagsLibraryMark,
  flagsWrittenText
} from "./bulk-screen-fixtures";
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

/**
 * The screen's other texts, each a key so no control of the screen's own is ever in a capture:
 * Control+Alt+R pastes chapter 7's text again under a heading of its own (T243 R1, a repeat's anchor
 * is a row: `--interact repeat=key:Control+Alt+R;wait:500`); Control+Alt+3 pastes one text three
 * times (V2: the middle copy answered). The paste mounts again on the new text.
 */
function useVariant(): "repeat" | "three" | null {
  const [variant, setVariant] = useState<"repeat" | "three" | null>(null);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!event.ctrlKey || !event.altKey) return;
      if (event.code === "KeyR") setVariant("repeat");
      else if (event.code === "Digit3") setVariant("three");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return variant;
}

function SeededPaste() {
  const modeSeed = useModeSeed<BulkSeed>();
  const variant = useVariant();
  const seed =
    variant && modeSeed?.text
      ? {
          ...modeSeed,
          text: variant === "repeat" ? bulkFlagsRepeatText(locale) : bulkFlagsThreeText(locale)
        }
      : modeSeed;
  return (
    <BulkSeedContext.Provider value={seed} key={variant ?? "seed"}>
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
