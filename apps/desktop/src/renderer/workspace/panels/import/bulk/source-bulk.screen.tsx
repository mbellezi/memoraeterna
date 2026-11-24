import { useEffect, useState } from "react";

import { writerFixtures } from "../../../add/add-screen-fixtures";
import { screenLocale } from "../../../screen-locale";
import type { ScreenModule } from "../../../surfaces";
import { FramedSource, useModeSeed } from "../../source-screen-frame";
import {
  bookDetail,
  workbenchBookAddress,
  workbenchFixtures
} from "../../source/source-workbench-fixtures";
import { bulkScreenLevels, bulkScreenText, bulkScreenTwelve } from "./bulk-screen-fixtures";
import { BulkSeedContext, type BulkSeed } from "./BulkPaste";

export const surface = "source-bulk";

const locale = screenLocale();

/**
 * "Colar vários capítulos" on the book in progress (T242, D47 frame 6a). Success: a text with three
 * `#` headings pasted; the preview lists chapters 10, 11 and 12 with their plan titles and pages
 * ("título do plano"), the words of each and its opening line; the text before the first heading
 * waits, "Juntar ao capítulo 10"; the cost and "Depois de criar" under them. Nothing is created yet.
 * Empty: the paste as it opens, nothing pasted yet, with its example (G5).
 */
const pasted: BulkSeed = { text: bulkScreenText(locale), open: true };
const start: BulkSeed = { text: "", open: true };

export const fixtures: ScreenModule["fixtures"] = {
  success: {
    ...writerFixtures(true),
    ...workbenchFixtures({ locale }),
    // K1c: the preview checks each row against the Library; none of these is there.
    "ingestion.findDuplicate": null,
    "screens.seed": pasted
  },
  empty: {
    ...writerFixtures(true),
    ...workbenchFixtures({ locale }),
    "ingestion.findDuplicate": null,
    "screens.seed": start
  }
};

/**
 * The screen's other texts, each a key so no control of the screen's own is ever in a capture:
 * Control+Alt+T, twelve chapters (T243, rows in sight with a long list: `rows12`); Control+Alt+H,
 * chapters with `##` sections (V1: a join, then the heading-level switch: `levels`). The paste mounts
 * again on the new text.
 */
function useVariant(): "twelve" | "levels" | null {
  const [variant, setVariant] = useState<"twelve" | "levels" | null>(null);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!event.ctrlKey || !event.altKey) return;
      if (event.code === "KeyT") setVariant("twelve");
      else if (event.code === "KeyH") setVariant("levels");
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
          text: variant === "twelve" ? bulkScreenTwelve(locale) : bulkScreenLevels(locale)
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
