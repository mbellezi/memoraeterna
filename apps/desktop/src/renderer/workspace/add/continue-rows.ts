import type { MessageKey, Translator } from "@app/i18n";

import { draftWhen } from "../panels/import/composer/composer-model";
import { draftsVersion, partDrafts } from "../panels/import/composer/draft-store";
import { partUnitOf, type PartUnit } from "../panels/import/composer/part-rules";
import { recentsSnapshot, type RecentContainer } from "../panels/import/composer/recents";

/**
 * The repeated act's entries (D47, frame 4a): Add's "Continuar" group and Cmd-K's commands list the
 * three most recent containers, each with the part that comes next; the first carries ⌘⌥N. One model
 * and one wording, so the menu and the palette never disagree.
 */

/** ⌘⌥N, printed ⌘ first, and its ARIA value. */
export const newPartShortcut = { keycap: "⌘⌥N", aria: "Meta+Alt+N" } as const;

/** The draft a row reads: its number and title, and when it was kept. */
export interface ContinueDraft {
  number: string | null;
  title: string;
  savedAt: string;
}

/**
 * One row: a recent container and the part it continues with. A slot that holds a draft says
 * "Continuar capítulo {number} em {title}" (T237's D1) and its draft; otherwise "Novo capítulo em
 * {title}" and the next part as its composer last saw it.
 */
export interface ContinueRow {
  id: string;
  title: string;
  type: RecentContainer["type"];
  /** The part's number ("6"), from the draft or the next slot; null for an article or unknown. */
  number: string | null;
  /** The planned or drafted title of the part, when one is known. */
  partTitle: string | null;
  draft: ContinueDraft | null;
  shortcut: typeof newPartShortcut | null;
}

export function continueRows(
  recents: ReadonlyArray<Pick<RecentContainer, "id" | "title" | "type" | "next">>,
  drafts: ReadonlyMap<string, ContinueDraft>
): ContinueRow[] {
  return recents.map((recent, index) => {
    const draft = drafts.get(recent.id) ?? null;
    return {
      id: recent.id,
      title: recent.title,
      type: recent.type,
      number: (draft ? draft.number : null) ?? recent.next?.number ?? null,
      partTitle: (draft?.title.trim() || null) ?? recent.next?.title ?? null,
      draft,
      shortcut: index === 0 ? newPartShortcut : null
    };
  });
}

let cached: {
  recents: readonly RecentContainer[];
  version: number;
  rows: ContinueRow[];
} | null = null;

/**
 * The rows now, parsed once per change: the recents' snapshot and the drafts' version are their
 * keys, so a render, a keystroke in Cmd-K or a second open of Add reads nothing again.
 */
export function currentContinueRows(
  recents: readonly RecentContainer[] = recentsSnapshot()
): ContinueRow[] {
  const version = draftsVersion();
  if (cached && cached.recents === recents && cached.version === version) return cached.rows;
  cached = { recents, version, rows: continueRows(recents, continueDrafts()) };
  return cached.rows;
}

/** The part drafts the rows read: each container's, its number and title. */
export function continueDrafts(
  drafts: ReturnType<typeof partDrafts> = partDrafts()
): Map<string, ContinueDraft> {
  return new Map(
    [...drafts].map(([id, draft]) => {
      const number = draft.fields?.chapterNumber ?? draft.fields?.sectionNumber ?? null;
      return [
        id,
        {
          number,
          title: draft.titleEdited || !numberOnly(draft.title, number) ? draft.title : "",
          savedAt: draft.savedAt
        }
      ];
    })
  );
}

/**
 * A title the composer made from the number alone ("Capítulo 6", in the language it was written
 * in): the row already says "capítulo 6", so it is not a title to repeat.
 */
function numberOnly(title: string, number: string | null): boolean {
  const words = title.trim().split(/\s+/u);
  return number !== null && words.length === 2 && fold(words[1] ?? "") === fold(number);
}

const newPartKeys: Record<PartUnit, MessageKey> = {
  chapters: "addFlow.continue.newPart.chapters",
  sections: "addFlow.continue.newPart.sections",
  articles: "addFlow.continue.newPart.articles"
};
const continuePartKeys: Record<PartUnit, MessageKey> = {
  chapters: "addFlow.continue.continuePart.chapters",
  sections: "addFlow.continue.continuePart.sections",
  articles: "addFlow.continue.continuePart.articles"
};
const nextKeys: Record<"chapters" | "sections", MessageKey> = {
  chapters: "addFlow.continue.next.chapters",
  sections: "addFlow.continue.next.sections"
};

/**
 * A row's words: "Novo capítulo em {title}" over "capítulo 6 · do plano: “Buracos negros”" (the next
 * part and its planned title), or "Continuar capítulo 6 em {title}" over "Buracos negros · rascunho
 * de ontem, 22:14" when that slot holds a draft (its title and its time). A drafted title
 * that only repeats the number ("Capítulo 6") is not said twice.
 */
export function continueRowCopy(
  t: Translator,
  row: ContinueRow,
  now: Date = new Date()
): { label: string; description: string } {
  const unit = partUnitOf(row.type);
  const number = unit === "articles" ? null : row.number;
  const continuing = row.draft !== null && (number !== null || unit === "articles");
  const label = continuing
    ? t(continuePartKeys[unit], { values: { number: number ?? "", title: row.title } })
    : t(newPartKeys[unit], { values: { title: row.title } });
  const next = number && unit !== "articles" ? t(nextKeys[unit], { values: { number } }) : "";
  const repeatsNumber = row.partTitle !== null && next !== "" && fold(row.partTitle) === fold(next);
  const description = [
    // "Continuar capítulo 6" already says which part; "Novo capítulo" says it below.
    continuing ? "" : next,
    row.partTitle && !repeatsNumber
      ? row.draft
        ? row.partTitle
        : t("addFlow.continue.planned", { values: { title: row.partTitle } })
      : "",
    row.draft
      ? t("addFlow.continue.draft", {
          values: { when: draftWhen(row.draft.savedAt, now, t.locale) }
        })
      : ""
  ]
    .filter(Boolean)
    .join(" · ");
  return { label, description };
}

const fold = (text: string) => text.trim().toLocaleLowerCase();
