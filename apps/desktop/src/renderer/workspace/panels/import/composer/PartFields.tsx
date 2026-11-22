import { AlertTriangle } from "lucide-react";
import { getLanguageDisplayName, type MessageKey, type Translator } from "@app/i18n";

import { Button } from "../../../../components/ui/button";
import { cn } from "../../../../lib/cn";
import { creatorsToField, type FormValues } from "../descriptor-values";
import { QuietTag } from "../page-parts";
import { liveTitle } from "./composer-model";
import type { PartContext } from "./part-context";
import { partTitleFromText, type ContainerType, type PartUnit } from "./part-rules";

/**
 * The part composer's own pieces (D47, frames 3a-3g): the line that names the part and its book, the
 * chips of the number and the pages, the summary of what the book gives, and the sibling warning.
 * The composer (`Composer.tsx`) mounts them when it writes a part.
 */

/** What the person sees of a part before typing a title: the copy keys of its unit. */
const placeKeys: Record<PartUnit, MessageKey> = {
  chapters: "import.part.place.chapters",
  sections: "import.part.place.sections",
  articles: "import.part.place.articles"
};
const titleFallbackKeys: Record<"chapters" | "sections", MessageKey> = {
  chapters: "import.part.titleFallback.chapters",
  sections: "import.part.titleFallback.sections"
};
export const numberLabelKeys: Record<"chapters" | "sections", MessageKey> = {
  chapters: "import.part.numberLabel.chapters",
  sections: "import.part.numberLabel.sections"
};
export const numberNameKeys: Record<"chapters" | "sections", MessageKey> = {
  chapters: "import.part.numberName.chapters",
  sections: "import.part.numberName.sections"
};
export const inheritedKeys: Record<ContainerType, MessageKey> = {
  Book: "import.part.inherited.Book",
  PeriodicalIssue: "import.part.inherited.PeriodicalIssue",
  AcademicPaper: "import.part.inherited.AcademicPaper"
};
export const inheritedMarkKeys: Record<ContainerType, MessageKey> = {
  Book: "import.part.inheritedMark.Book",
  PeriodicalIssue: "import.part.inheritedMark.PeriodicalIssue",
  AcademicPaper: "import.part.inheritedMark.AcademicPaper"
};
export const ownKeys: Record<PartUnit, MessageKey> = {
  chapters: "import.part.own.chapters",
  sections: "import.part.own.sections",
  articles: "import.part.own.articles"
};
export const saveNextKeys: Record<PartUnit, MessageKey> = {
  chapters: "import.part.saveNext.chapters",
  sections: "import.part.saveNext.sections",
  articles: "import.part.saveNext.articles"
};
export const savedKeys: Record<PartUnit, MessageKey> = {
  chapters: "import.part.saved.chapters",
  sections: "import.part.saved.sections",
  articles: "import.part.saved.articles"
};
export const savedRunningKeys: Record<PartUnit, MessageKey> = {
  chapters: "import.part.savedRunning.chapters",
  sections: "import.part.savedRunning.sections",
  articles: "import.part.savedRunning.articles"
};
const siblingKeys: Record<PartUnit, MessageKey> = {
  chapters: "import.part.sibling.chapters",
  sections: "import.part.sibling.sections",
  articles: "import.part.sibling.articles"
};
export const languageOfferKeys: Record<ContainerType, MessageKey> = {
  Book: "import.part.languageOffer.Book",
  PeriodicalIssue: "import.part.languageOffer.PeriodicalIssue",
  AcademicPaper: "import.part.languageOffer.AcademicPaper"
};
/** "Não deu para mudar o idioma do livro.": the offer stays, with this before it. */
export const languageFailedKeys: Record<ContainerType, MessageKey> = {
  Book: "import.part.languageFailedFor.Book",
  PeriodicalIssue: "import.part.languageFailedFor.PeriodicalIssue",
  AcademicPaper: "import.part.languageFailedFor.AcademicPaper"
};
/** "Este livro tem mais de 1.000 partes: confira o número." (the read stopped at its cap). */
export const overCapKeys: Record<ContainerType, MessageKey> = {
  Book: "import.part.overCap.Book",
  PeriodicalIssue: "import.part.overCap.PeriodicalIssue",
  AcademicPaper: "import.part.overCap.AcademicPaper"
};
export const panelTitleKeys: Record<PartUnit, MessageKey> = {
  chapters: "import.part.panelTitle.chapters",
  sections: "import.part.panelTitle.sections",
  articles: "import.part.panelTitle.articles"
};

/** Where a part's title comes from: the person, its text, the plan, or its number. */
export type PartTitleSource = "edited" | "text" | "plan" | "number";

/**
 * A part's title (D47): what the person wrote; else, for a numbered part, a heading or a short first
 * line of the text, the planned title, the number's label ("Capítulo 8"); for an article, its first
 * non-empty line (D46's rule), else the planned title.
 */
export function partTitle(
  t: Translator,
  context: PartContext,
  input: { content: string; edited: string | null; number: string }
): { title: string; source: PartTitleSource } {
  if (input.edited !== null) return { title: input.edited, source: "edited" };
  if (context.unit === "articles") {
    const line = liveTitle(input.content);
    if (line) return { title: line, source: "text" };
    return context.plannedTitle
      ? { title: context.plannedTitle, source: "plan" }
      : { title: "", source: "number" };
  }
  const fromText = partTitleFromText(input.content);
  if (fromText) return { title: fromText, source: "text" };
  if (context.plannedTitle) return { title: context.plannedTitle, source: "plan" };
  return {
    title: input.number.trim()
      ? t(titleFallbackKeys[context.unit], { values: { number: input.number.trim() } })
      : "",
    source: "number"
  };
}

/** The line over the title: "Capítulo 6 de Uma breve história do tempo", "Artigo de Piauí nº 218". */
export function partPlace(t: Translator, context: PartContext, number: string): string {
  if (context.unit !== "articles" && !number.trim()) return context.container.title;
  return t(placeKeys[context.unit], {
    values: { number: number.trim(), title: context.container.title }
  });
}

const fold = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .toLocaleLowerCase("en")
    .replace(/\s+/gu, " ")
    .trim();

/** A sibling that already has this title (main's duplicate match by kind and title would meet it). */
export function siblingWithTitle(context: PartContext, title: string) {
  const wanted = fold(title);
  if (!wanted) return null;
  return context.siblings.find((part) => fold(part.title) === wanted) ?? null;
}

/**
 * A language's name inside a sentence: "português", "inglês" (lower case where the language writes
 * its language names so; English keeps "English").
 */
export function languageInText(t: Translator, code: string): string {
  const name = getLanguageDisplayName(t.locale, code);
  // "português (Brasil)": the language's name in lower case, as a sentence says it; the region in
  // brackets is a name and keeps its capital.
  if (t.locale.startsWith("en")) return name;
  return name.replace(/^[^(]+/u, (head) => head.toLocaleLowerCase(t.locale));
}

/** The inherited values as the "Detalhes" line reads them: "Stephen Hawking, 2015, português". */
export function inheritedSummary(
  t: Translator,
  names: readonly string[],
  values: FormValues
): string {
  return names
    .map((name) => {
      const value = values[name]?.trim() ?? "";
      if (!value) return "";
      if (name === "creators") return creatorsToField(value).split("; ").join(", ");
      if (name === "publicationDate") return value.slice(0, 4);
      if (name === "language") return value === "und" ? "" : languageInText(t, value);
      return value;
    })
    .filter(Boolean)
    .join(", ");
}

/**
 * "Já existe um capítulo com este título neste livro" (frame 3c): said before saving, with the
 * sibling to open and the planned title to take instead.
 */
export function SiblingBand({
  t,
  unit,
  title,
  onOpen,
  onUsePlanTitle
}: {
  t: Translator;
  unit: PartUnit;
  title: string;
  onOpen?: (() => void) | undefined;
  onUsePlanTitle?: (() => void) | undefined;
}) {
  return (
    <div
      role="status"
      data-part-sibling=""
      className={cn(
        "flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg border border-warning bg-warning-soft px-3 py-2 text-sm text-foreground"
      )}
    >
      <span className="flex min-w-0 flex-1 items-start gap-2 [&>svg]:mt-0.5 [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-warning">
        <AlertTriangle aria-hidden="true" />
        <span className="min-w-0 [overflow-wrap:anywhere]">
          {t(siblingKeys[unit], { values: { title } })}
        </span>
      </span>
      {onOpen ? (
        <Button variant="link" size="sm" onClick={onOpen}>
          {t("import.flow.open")}
        </Button>
      ) : null}
      {onUsePlanTitle ? (
        <Button variant="secondary" size="sm" onClick={onUsePlanTitle}>
          {t("import.part.usePlanTitle")}
        </Button>
      ) : null}
    </div>
  );
}

/** A quiet tag beside a prefilled chip or title: "do plano", "sugerido", "detectado". */
export function PartTag({ children }: { children: string }) {
  return <QuietTag>{children}</QuietTag>;
}
