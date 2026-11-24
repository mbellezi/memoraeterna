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
import { bulkScreenText, bulkScreenTwelve } from "./bulk-screen-fixtures";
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
 * The screen's `rows12` state (T243, rows in sight with a long list): Control+Alt+T swaps the pasted
 * text for twelve chapters and mounts the paste again. A key, so no control of the screen's own is
 * ever in a capture: `--interact rows12=key:Control+Alt+T;wait:400`.
 */
function useTwelve(): boolean {
  const [twelve, setTwelve] = useState(false);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey && event.altKey && event.code === "KeyT") setTwelve(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return twelve;
}

function SeededPaste() {
  const modeSeed = useModeSeed<BulkSeed>();
  const twelve = useTwelve();
  const seed =
    twelve && modeSeed?.text ? { ...modeSeed, text: bulkScreenTwelve(locale) } : modeSeed;
  return (
    <BulkSeedContext.Provider value={seed} key={twelve ? "twelve" : "seed"}>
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
