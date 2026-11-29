import type { Translator } from "@app/i18n";

import { openManualDraft } from "../../panels/import/composer/draft-opener";
import { manualDraftParam } from "../../panels/import/composer/draft-store";
import { ManualDraftList, useManualDrafts } from "../../panels/import/composer/ManualDraftList";
import { formatView } from "../../route";

/**
 * The Library's drafts (F7, the owner's request of 11-29): the manual sources kept as drafts, above
 * the sources, while the list shows every source (no state chip, no area chosen). The filter's text
 * narrows them by title as it narrows the sources. A row opens the draft's composer (its panel
 * focused when one is open for it).
 */
export function LibraryDrafts({
  t,
  text,
  shown,
  onOpen
}: {
  t: Translator;
  /** The filter's text, if any. */
  text: string | undefined;
  /** Whether the list shows every source now. */
  shown: boolean;
  /** The Library's own open, when the app registered no opener (a screen, a test). */
  onOpen: (address: string) => void;
}) {
  const all = useManualDrafts();
  if (!shown) return null;
  const needle = text?.trim().toLocaleLowerCase(t.locale) ?? "";
  const drafts = needle
    ? all.filter((draft) => draft.title.toLocaleLowerCase(t.locale).includes(needle))
    : all;
  if (drafts.length === 0) return null;
  return (
    <div className="flex-none px-8 pb-3" data-library-drafts="">
      <ManualDraftList
        t={t}
        drafts={drafts}
        className="max-w-2xl rounded-lg border border-border px-4 py-3"
        onContinue={(draft) => {
          const param = manualDraftParam(draft.key);
          if (!openManualDraft(param)) onOpen(formatView({ view: "import", draft: param }));
        }}
      />
    </div>
  );
}
