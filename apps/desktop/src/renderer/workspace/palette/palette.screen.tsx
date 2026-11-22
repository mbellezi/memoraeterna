import { createPreviewBatcher } from "../preview-batcher";
import { screenTranslator } from "../screen-locale";
import { defaultWorkspace } from "../state";
import type { ScreenModule } from "../surfaces";
import { writeDraft } from "../panels/import/composer/draft-store";
import { clearRecents, rememberContainer } from "../panels/import/composer/recents";
import { screenVariant } from "../panels/import/screen-variant";
import { Palette } from "./Palette";
import { backdropRows, omniFixture, recentFixture, resolveManyFixture } from "./palette-fixtures";

export const surface = "palette";

/** The palette is an overlay on the whole window: the screens tool shows it with no stand around it. */
export const fullWindow = true;

const t = screenTranslator();
const noop = () => undefined;

export const fixtures: ScreenModule["fixtures"] = {
  success: {
    "search.omni": omniFixture(false),
    "objects.resolveMany": resolveManyFixture(),
    "viewHistory.list": recentFixture(false)
  },
  empty: {
    "search.omni": omniFixture(true),
    "objects.resolveMany": resolveManyFixture(),
    "viewHistory.list": recentFixture(true)
  }
};

/**
 * The "continue" variant (`screen-variant.ts`, T239): three recent containers, the book holding a
 * draft of its chapter 6, and "> capítulo" typed: the actions list "Continuar capítulo 6 em …"
 * (the card's D1), the first with ⌘⌥N (frame 4b).
 */
const continuing = screenVariant === "continue";
let seeded = false;
function seedRecents(): void {
  if (seeded) return;
  seeded = true;
  clearRecents();
  rememberContainer({
    id: "00000000-0000-4000-8000-0000000000c1",
    title: "Quatro Cinco Um, nº 88",
    type: "PeriodicalIssue"
  });
  rememberContainer({
    id: "00000000-0000-4000-8000-0000000000a1",
    title: "The Power of Testing Memory",
    type: "AcademicPaper",
    next: { number: "4" }
  });
  rememberContainer({
    id: "00000000-0000-4000-8000-0000000000b1",
    title: "Uma breve história do tempo",
    type: "Book",
    next: { number: "6", title: "Buracos negros" }
  });
  writeDraft(
    {
      kind: "BookChapter",
      title: "Buracos negros",
      titleEdited: false,
      text: "O termo buraco negro é de origem muito recente.",
      fields: { chapterNumber: "6" },
      savedAt: new Date(Date.now() - 16 * 3_600_000).toISOString()
    },
    "00000000-0000-4000-8000-0000000000b1"
  );
}

/**
 * The palette open over a list, with "ferment" typed: the real component over the fake `window.app`.
 * Success lists the groups, empty is the answer with nothing in it, error is a search that fails
 * (the actions still work) and loading is a search that has not answered.
 */
export function render() {
  if (continuing) seedRecents();
  const batcher = createPreviewBatcher({
    resolveMany: (input) => window.app.objects.resolveMany(input)
  });
  return (
    <div className="h-full min-h-[640px] bg-background">
      <ul className="m-0 grid max-w-3xl list-none gap-0 p-8 text-sm text-secondary-foreground">
        {backdropRows.map((row) => (
          <li key={row} className="border-b border-border py-4">
            {row}
          </li>
        ))}
      </ul>
      <Palette
        t={t}
        state={defaultWorkspace("2026-11-11")}
        initialQuery={continuing ? "> capítulo" : "ferment"}
        onEffect={noop}
        onClose={noop}
        portal={false}
        batcher={batcher}
      />
    </div>
  );
}
