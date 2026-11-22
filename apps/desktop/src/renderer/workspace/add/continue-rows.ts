import type { MessageKey, Translator } from "@app/i18n";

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
const continueShortKeys: Record<PartUnit, MessageKey> = {
  chapters: "addFlow.continue.continueShort.chapters",
  sections: "addFlow.continue.continueShort.sections",
  articles: "addFlow.continue.continueShort.articles"
};

/**
 * What tells a row apart at a glance (frame 4a): a draft waiting, or the kind of part that comes
 * next (a book's chapter, a paper's section, an issue's article).
 */
export type ContinueGlyph = "draft" | PartUnit;

export function continueGlyph(row: ContinueRow): ContinueGlyph {
  const unit = partUnitOf(row.type);
  return isContinuing(row, unit) ? "draft" : unit;
}

const isContinuing = (row: ContinueRow, unit: PartUnit) =>
  row.draft !== null && (row.number !== null || unit === "articles");

/** A draft row's second line, in characters, beside its keycap in the 452 px menu (frame 4a). */
export const continueLineChars = 52;

/** A title cut at a word near `max` characters, ending in "…"; a short one is kept whole. */
export function fitTitle(title: string, max: number): string {
  const chars = Array.from(title.trim());
  if (chars.length <= max) return chars.join("");
  const cut = chars.slice(0, max - 1).join("");
  // A cut that already ends a word keeps it; otherwise it steps back to the last whole word.
  const endsWord = /[\s\p{P}]/u.test(chars[max - 1] ?? " ");
  const space = cut.lastIndexOf(" ");
  const kept = endsWord ? cut : space >= 3 ? cut.slice(0, space) : cut;
  return `${kept.replace(/[\s\p{P}]+$/u, "")}…`;
}

/** A draft's day, as the row says it: "rascunho de hoje", "rascunho de ontem", "rascunho de 18 de nov.". */
export function draftDay(t: Translator, savedAt: string, now: Date): string {
  const at = new Date(savedAt);
  if (Number.isNaN(at.getTime())) return "";
  const startOf = (date: Date) =>
    new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const days = Math.round((startOf(at) - startOf(now)) / 86_400_000);
  if (days === 0) return t("addFlow.continue.draftToday");
  if (days === -1) return t("addFlow.continue.draftYesterday");
  const when = new Intl.DateTimeFormat(t.locale, { day: "numeric", month: "short" }).format(at);
  return t("addFlow.continue.draft", { values: { when } });
}
/**
 * A draft row's one line (T239 r3): the container's title, the one thing that says where the text
 * goes, is kept whole as far as the line allows. When the line does not fit, the draft's title goes
 * first, then "rascunho de ontem" shortens to "rascunho"; the container's title is cut ("…") only
 * when it alone does not fit.
 */
export function draftLine(
  container: string,
  partTitle: string,
  day: string,
  t: Translator,
  room: number = continueLineChars
): string {
  const short = t("addFlow.continue.draftShort");
  const line = (...parts: string[]) => parts.filter(Boolean).join(" · ");
  const fits = (text: string) => Array.from(text).length <= room;
  for (const candidate of [
    line(container, partTitle, day),
    line(container, day),
    line(container, short)
  ])
    if (fits(candidate)) return candidate;
  return line(fitTitle(container, Math.max(1, room - Array.from(short).length - 3)), short);
}

const nextKeys: Record<"chapters" | "sections", MessageKey> = {
  chapters: "addFlow.continue.next.chapters",
  sections: "addFlow.continue.next.sections"
};

/**
 * A row's words. A next part: "Novo capítulo em {title}" over "capítulo 6 · do plano: “Buracos
 * negros”" (the part and its planned title). A slot that holds a draft (frame 4a, T239 r2):
 * "Continuar capítulo 6" over "Uma breve história do tempo · rascunho de ontem" (the container,
 * then the draft's title and its day as the line allows: `draftLine`). A drafted title that only repeats the number
 * ("Capítulo 6") is not said twice. `longLabel` names the container in one line, for Cmd-K, whose
 * rows have no second line.
 */
export function continueRowCopy(
  t: Translator,
  row: ContinueRow,
  now: Date = new Date()
): { label: string; description: string; longLabel: string } {
  const unit = partUnitOf(row.type);
  const number = unit === "articles" ? null : row.number;
  const next = number && unit !== "articles" ? t(nextKeys[unit], { values: { number } }) : "";
  const repeatsNumber = row.partTitle !== null && next !== "" && fold(row.partTitle) === fold(next);
  const partTitle = row.partTitle && !repeatsNumber ? row.partTitle : "";
  if (row.draft && isContinuing(row, unit)) {
    return {
      label: t(continueShortKeys[unit], { values: { number: number ?? "" } }),
      longLabel: t(continuePartKeys[unit], { values: { number: number ?? "", title: row.title } }),
      description: draftLine(row.title, partTitle, draftDay(t, row.draft.savedAt, now), t)
    };
  }
  const label = t(newPartKeys[unit], { values: { title: row.title } });
  return {
    label,
    longLabel: label,
    description: [
      next,
      partTitle
        ? row.draft
          ? partTitle
          : t("addFlow.continue.planned", { values: { title: partTitle } })
        : "",
      row.draft ? draftDay(t, row.draft.savedAt, now) : ""
    ]
      .filter(Boolean)
      .join(" · ")
  };
}

const fold = (text: string) => text.trim().toLocaleLowerCase();
