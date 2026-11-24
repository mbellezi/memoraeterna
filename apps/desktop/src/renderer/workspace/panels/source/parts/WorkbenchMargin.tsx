import { BookOpen, ChevronLeft, ChevronRight } from "lucide-react";
import { Fragment, useId, type ReactNode } from "react";
import { formatObjectAddress } from "@app/domain";
import type { MessageKey, Translator } from "@app/i18n";

import { draftDay } from "../../../add/continue-rows";
import { Button } from "../../../../components/ui/button";
import { Tooltip } from "../../../../components/ui/tooltip";
import { cn } from "../../../../lib/cn";
import type { ContainerType, PartUnit } from "../../import/composer/part-rules";
import { splitSentence } from "../source-panel-model";
import { metadataEntries } from "../source-parts";
import { partNeighbours, type PartTarget, type WorkbenchRow } from "./parts-model";
import type { Workbench } from "./use-workbench";
import type { WorkbenchContainer } from "./workbench-controller";
import { CountLine, ProgressLine, WriteButton } from "./WorkbenchBits";

/**
 * The workbench's margin and lines (frames 1a and 2a): on a container's page the cover, the record
 * and the plan; on a part's page "Capítulo 7 de <livro>" with "Anterior" and "Próximo", and the
 * book's card with the same target as the book's page. At 1440 they sit in the page's 264 px margin;
 * below 760 px the margin folds and the plan line and the book line move under the meta line.
 */

const kicker = "m-0 mb-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase";

/**
 * The cover as type: the record's title and first author on a card (no picture is read: the
 * renderer has no path to a stored cover). The same card on the book's page and in a part's
 * margin; the author wraps to a fourth line before it is cut.
 */
export function TypeCover({
  container,
  size = "large"
}: {
  container: WorkbenchContainer;
  size?: "large" | "small";
}) {
  const author = metadataEntries({ descriptor: container.descriptor }).find(
    ([key]) => key === "creators"
  )?.[1];
  return (
    <div
      aria-hidden="true"
      data-type-cover=""
      className={cn(
        "flex shrink-0 flex-col justify-between overflow-hidden rounded-sm border border-border-strong bg-soft",
        size === "large" ? "h-36 w-24 p-2.5" : "h-20 w-14 p-1.5"
      )}
    >
      {size === "large" ? (
        <span className="line-clamp-5 font-reading text-sm leading-tight font-semibold text-foreground [overflow-wrap:break-word]">
          {container.title}
        </span>
      ) : null}
      {size === "small" ? <BookOpen className="m-auto size-5 text-secondary-foreground" /> : null}
      {author && size === "large" ? (
        <span className="line-clamp-4 text-xs leading-tight text-secondary-foreground uppercase">
          {author.split(",")[0]}
        </span>
      ) : null}
    </div>
  );
}

const recordKeys: Record<ContainerType, string[]> = {
  Book: [
    "creators",
    "publisher",
    "year",
    "publicationDate",
    "isbn13",
    "isbn10",
    "pageCount",
    "language"
  ],
  AcademicPaper: ["creators", "venue", "year", "doi", "pageCount", "language"],
  PeriodicalIssue: ["publicationTitle", "issue", "volume", "publicationDate", "issn", "language"]
};

/** The record's label: the registry's own (D7), "Nome da publicação" from the import's fields. */
function recordLabel(key: string, t: Translator): string {
  return key === "publicationTitle"
    ? t("import.metadataFields.publicationTitle")
    : t(`sourcePage.fields.${key}` as MessageKey);
}

/** "Português" for "pt-BR": the language's own name in the reader's language, capitalised. */
export function languageName(code: string, locale: string): string {
  try {
    const name = new Intl.DisplayNames([locale], {
      type: "language",
      languageDisplay: "standard"
    }).of(code.split("-")[0] ?? code);
    return name ? name.charAt(0).toLocaleUpperCase(locale) + name.slice(1) : code;
  } catch {
    return code;
  }
}

/**
 * A value with no space (a DOI, an ISSN, a link) breaks after its "/" and "." when it does not fit
 * the column, never inside a token ("10.5555/streets.202" over "3.12", T243); one that fits stays
 * whole. A token longer than the column still breaks anywhere, the last resort of the cell.
 */
export function breakAtSeparators(value: string): ReactNode {
  if (/\s/u.test(value) || !/[/.]/u.test(value)) return value;
  const pieces = value.split(/(?<=[/.])/u);
  return pieces.map((piece, index) => (
    <Fragment key={index}>
      {index > 0 ? <wbr /> : null}
      {piece}
    </Fragment>
  ));
}

function recordEntries(container: WorkbenchContainer): Array<[string, string]> {
  const descriptor = container.descriptor;
  const known = new Map(metadataEntries({ descriptor }));
  const title = descriptor.publicationTitle;
  if (typeof title === "string" && title.trim()) known.set("publicationTitle", title.trim());
  // A book's year: its publication date's year when no year is stored.
  if (container.type === "Book" && !known.has("year")) {
    const date = known.get("publicationDate");
    const year = date ? /^\d{4}/u.exec(date)?.[0] : undefined;
    if (year) {
      known.set("year", year);
      known.delete("publicationDate");
    }
  }
  if (!known.has("language") && container.language && container.language !== "und")
    known.set("language", container.language);
  return recordKeys[container.type].flatMap((key): Array<[string, string]> => {
    const value = known.get(key);
    return value ? [[key, value]] : [];
  });
}

const planHelpKeys: Record<PartUnit, MessageKey> = {
  chapters: "sourcePage.parts.planHelp.chapters",
  sections: "sourcePage.parts.planHelp.sections",
  articles: "sourcePage.parts.planHelp.articles"
};

const planKeys: Record<PartUnit, MessageKey> = {
  chapters: "sourcePage.parts.plan.line.chapters",
  sections: "sourcePage.parts.plan.line.sections",
  articles: "sourcePage.parts.plan.line.articles"
};

/**
 * "Plano: 12 capítulos" with the count in the primary ink, or "Sem plano ainda", each with the
 * planner's door when the page gives one (D68: "Editar plano", "Planejar pelo sumário"; the empty
 * book's card holds its own, so its margin line has none, frame 1b).
 */
export function PlanLine({
  t,
  container,
  unit,
  className,
  onPlan,
  planOpen = false
}: {
  t: Translator;
  container: WorkbenchContainer;
  unit: PartUnit;
  className?: string;
  onPlan?: () => void;
  /**
   * The planner is open (T242 K2): its door is unavailable, so no second opening captures a newer
   * stamp than the one the open planner guards its save with.
   */
  planOpen?: boolean;
}) {
  const count = container.plan?.entries.length ?? 0;
  const label = t(count === 0 ? "sourcePage.plan.open.none" : "sourcePage.plan.open.edit");
  const door = !onPlan ? null : planOpen ? (
    <Tooltip label={t("sourcePage.plan.open.already")} tone="raised" side="top" align="end">
      <Button
        type="button"
        variant="link"
        size="sm"
        className="-my-1"
        data-plan-open=""
        unavailable
      >
        {label}
      </Button>
    </Tooltip>
  ) : (
    <Button
      type="button"
      variant="link"
      size="sm"
      className="-my-1"
      data-plan-open=""
      onClick={onPlan}
    >
      {label}
    </Button>
  );
  if (count === 0)
    return (
      <p
        className={cn(
          "m-0 flex flex-wrap items-center gap-x-1 text-sm text-secondary-foreground",
          className
        )}
      >
        <span className="mr-1">{t("sourcePage.parts.plan.none")}</span>
        {door}
      </p>
    );
  const sentence = t(planKeys[unit], { values: { count: "{count}" } });
  const parts = splitSentence(sentence, "{count}");
  return (
    <p
      className={cn(
        "m-0 flex flex-wrap items-center gap-x-1 text-sm text-secondary-foreground",
        className
      )}
      data-plan-line=""
    >
      {/* What a plan is, on hover and focus of the line's own words. */}
      <Tooltip label={t(planHelpKeys[unit])} tone="raised" side="top" align="start">
        <span
          tabIndex={0}
          className="rounded-sm focus-visible:outline-2 focus-visible:outline-accent"
        >
          {parts ? (
            <>
              {parts[0]}
              <span className="font-semibold text-foreground">
                {new Intl.NumberFormat(t.locale).format(count)}
                {parts[1]}
              </span>
            </>
          ) : (
            t(planKeys[unit], { values: { count } })
          )}
        </span>
      </Tooltip>
      {door ? <span aria-hidden="true">·</span> : null}
      {door}
    </p>
  );
}

/** The container's margin (frame 1a): the cover, the record on a label-left grid, the plan. */
export function ContainerMargin({
  t,
  container,
  unit,
  onPlan,
  planOpen = false,
  showPlan = true
}: {
  t: Translator;
  container: WorkbenchContainer;
  unit: PartUnit;
  /** The planner's door on the plan line (none on an empty book's page: its card has one). */
  onPlan?: () => void;
  /** The planner is open: the door is unavailable (K2). */
  planOpen?: boolean;
  /** The plan line only where the workbench means something (`showsPartsWorkbench`, D1). */
  showPlan?: boolean;
}) {
  const entries = recordEntries(container);
  return (
    <div className="grid content-start gap-5" data-workbench-margin="">
      <TypeCover container={container} />
      {entries.length > 0 ? (
        <dl className="m-0 grid grid-cols-[7.75rem_minmax(0,1fr)] gap-x-3 gap-y-2 text-sm leading-5">
          {entries.map(([key, value]) => (
            <div key={key} className="contents">
              <dt className="whitespace-nowrap text-secondary-foreground">{recordLabel(key, t)}</dt>
              <dd className="m-0 min-w-0 text-foreground [overflow-wrap:anywhere]">
                {key === "language" ? languageName(value, t.locale) : breakAtSeparators(value)}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
      {/* The line names itself ("Plano: 12 capítulos"): no kicker above it to say "Plano" twice. */}
      {showPlan ? (
        <PlanLine
          t={t}
          container={container}
          unit={unit}
          planOpen={planOpen}
          {...(onPlan ? { onPlan } : {})}
        />
      ) : null}
    </div>
  );
}

const marginKeys: Record<ContainerType, MessageKey> = {
  Book: "sourcePage.parts.margin.Book",
  AcademicPaper: "sourcePage.parts.margin.AcademicPaper",
  PeriodicalIssue: "sourcePage.parts.margin.PeriodicalIssue"
};

/**
 * Under the book card's button, what the button does not say: the slot's planned title and, for a
 * draft, its day ("Buracos negros · rascunho de ontem"); the button already names the number. Each
 * piece is kept whole on its line (the line breaks between pieces, never inside "rascunho de
 * ontem").
 */
function NextWords({ t, target, now }: { t: Translator; target: PartTarget; now: Date }) {
  const pieces = [
    target.title ?? "",
    target.draft ? draftDay(t, target.draft.savedAt, now) : ""
  ].filter(Boolean);
  if (pieces.length === 0) return null;
  // "A seguir: Buracos negros · rascunho de ontem": the label, then what the button does not say.
  const sentence = t("sourcePage.parts.next", { values: { part: "{part}" } });
  const [before, after] = splitSentence(sentence, "{part}") ?? ["", ""];
  return (
    <p className="m-0 text-sm text-secondary-foreground [text-wrap:pretty]" data-next-line="">
      {before}
      {pieces.map((piece, index) => (
        <Fragment key={index}>
          {index > 0 ? " · " : null}
          <span className={piece.length <= 40 ? "whitespace-nowrap" : undefined}>{piece}</span>
        </Fragment>
      ))}
      {after}
    </p>
  );
}

/** The book's card in a part's margin (frame 2a): the same target as the book's page. */
export function BookCard({
  t,
  workbench,
  onOpen,
  now = new Date()
}: {
  t: Translator;
  workbench: Workbench;
  onOpen: (address: string) => void;
  now?: Date;
}) {
  const { container, target, counts, unit, rows } = workbench;
  if (!container || !target || !counts || !unit) return null;
  const record = recordEntries(container);
  const byline = [
    record.find(([key]) => key === "creators")?.[1],
    record.find(([key]) => key === "year")?.[1]
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <section className="grid content-start gap-3" data-book-card="">
      <h3 className={kicker}>{t(marginKeys[container.type])}</h3>
      <TypeCover container={container} />
      <div>
        <div className="min-w-0">
          <button
            type="button"
            onClick={() => onOpen(formatObjectAddress({ kind: "source", id: container.id }))}
            className={cn(
              "rounded-sm text-left font-reading text-base leading-snug font-semibold text-foreground",
              "hover:underline focus-visible:outline-2 focus-visible:outline-offset-2",
              "focus-visible:outline-accent [overflow-wrap:anywhere]"
            )}
          >
            {container.title}
          </button>
          {byline ? <p className="m-0 mt-1 text-xs text-secondary-foreground">{byline}</p> : null}
        </div>
      </div>
      <CountLine t={t} counts={counts} />
      <ProgressLine t={t} unit={unit} rows={rows} />
      <WriteButton
        t={t}
        target={target}
        unit={unit}
        onWrite={workbench.write}
        variant="secondary"
        className="justify-self-start"
      />
      <NextWords t={t} target={target} now={now} />
    </section>
  );
}

/** Below 760 px, under the meta line of a part's page: the count and the same button (frame 2a). */
export function BookLine({ t, workbench }: { t: Translator; workbench: Workbench }) {
  const { target, counts, unit } = workbench;
  if (!target || !counts || !unit) return null;
  return (
    <div className="mb-5 flex flex-wrap items-center gap-x-4 gap-y-2" data-book-line="">
      <CountLine t={t} counts={counts} />
      <WriteButton
        t={t}
        target={target}
        unit={unit}
        onWrite={workbench.write}
        variant="secondary"
      />
    </div>
  );
}

const partLineKeys: Record<PartUnit, MessageKey> = {
  chapters: "sourcePage.parts.partLine.chapters",
  sections: "sourcePage.parts.partLine.sections",
  articles: "sourcePage.parts.partLine.articles"
};

function neighbourLabel(
  row: Extract<WorkbenchRow, { kind: "part" }>,
  unit: PartUnit,
  t: Translator
) {
  if (unit === "articles" || !row.number)
    return t("sourcePage.parts.neighbour.articles", { values: { title: row.title } });
  if (row.value === null)
    return t("sourcePage.parts.neighbour.label", {
      values: { label: row.number, title: row.title }
    });
  return t(
    unit === "sections"
      ? "sourcePage.parts.neighbour.sections"
      : "sourcePage.parts.neighbour.chapters",
    { values: { number: row.number, title: row.title } }
  );
}

const notWrittenKeys: Record<PartUnit, MessageKey> = {
  chapters: "sourcePage.parts.notWritten.chapters",
  sections: "sourcePage.parts.notWritten.sections",
  articles: "sourcePage.parts.notWritten.articles"
};

/**
 * "Anterior" or "Próximo" with nowhere to go: the kit's unavailable button (the form primitives' one
 * disabled language, as "Salvar ordem" on the book's page), `aria-disabled` so it keeps its place in
 * the Tab order, and the reason on hover, on focus and as its description.
 */
function EdgeButton({
  side,
  label,
  reason,
  reasonId
}: {
  side: "previous" | "next";
  label: string;
  reason: string;
  reasonId: string;
}) {
  return (
    <>
      <span id={reasonId} className="sr-only">
        {reason}
      </span>
      <Tooltip label={reason} tone="raised" side="bottom" align="end">
        <Button
          type="button"
          variant="secondary"
          size="compact"
          unavailable
          data-part-neighbour={side}
          aria-describedby={reasonId}
        >
          {side === "previous" ? <ChevronLeft aria-hidden="true" /> : null}
          {label}
          {side === "next" ? <ChevronRight aria-hidden="true" /> : null}
        </Button>
      </Tooltip>
    </>
  );
}

const edgeKeys: Record<"first" | "last", Record<PartUnit, MessageKey>> = {
  first: {
    chapters: "sourcePage.parts.first.chapters",
    sections: "sourcePage.parts.first.sections",
    articles: "sourcePage.parts.first.articles"
  },
  last: {
    chapters: "sourcePage.parts.last.chapters",
    sections: "sourcePage.parts.last.sections",
    articles: "sourcePage.parts.last.articles"
  }
};

/**
 * "Capítulo 7 de <livro>" over a part's `h1`, the book a link back, with "Anterior" and "Próximo"
 * in the list's order (D47). A tooltip names the neighbour; "Próximo" also says the planned parts it
 * steps over ("o 8 ainda não foi escrito"). At an end the button stays in place, unavailable, and
 * says why on hover and focus (`EdgeButton`).
 */
export function PartLine({
  t,
  workbench,
  partId,
  partNumber,
  onOpen
}: {
  t: Translator;
  workbench: Workbench;
  partId: string;
  partNumber: string | null;
  onOpen: (address: string) => void;
}) {
  const reasonId = useId();
  const { container, unit, rows } = workbench;
  if (!container || !unit) return null;
  const neighbours = partNeighbours(rows, partId);
  const own = rows.find((row) => row.kind === "part" && row.id === partId);
  const number = (own?.number ?? partNumber)?.trim() || null;
  const sentence =
    unit !== "articles" && !number
      ? t(
          unit === "sections"
            ? "sourcePage.parts.partLineNoNumber.sections"
            : "sourcePage.parts.partLineNoNumber.chapters",
          { values: { book: "{book}" } }
        )
      : t(partLineKeys[unit], { values: { number: number ?? "", book: "{book}" } });
  const pieces = splitSentence(sentence, "{book}") ?? [sentence, ""];
  const skipped = neighbours?.skippedBeforeNext ?? [];
  const skippedWords =
    skipped.length === 0 || unit === "articles"
      ? null
      : skipped.length === 1
        ? t(
            unit === "sections"
              ? "sourcePage.parts.skipped.sections.one"
              : "sourcePage.parts.skipped.chapters.one",
            { values: { number: skipped[0]! } }
          )
        : t(
            unit === "sections"
              ? "sourcePage.parts.skipped.sections.many"
              : "sourcePage.parts.skipped.chapters.many",
            { values: { numbers: skipped.join(", ") } }
          );
  const go = (id: string) => onOpen(formatObjectAddress({ kind: "source", id }));
  const neighbourButton = (side: "previous" | "next") => {
    const row = side === "previous" ? neighbours?.previous : neighbours?.next;
    const label = t(
      side === "previous" ? "sourcePage.parts.previous" : "sourcePage.parts.nextPart"
    );
    if (!row) {
      // Why there is no neighbour, true for the case: the first part, the next one not written
      // yet ("O capítulo 10 ainda não foi escrito"), or the last part.
      const planned = side === "next" ? neighbours?.plannedAfter : null;
      const reason = planned
        ? t(notWrittenKeys[unit], {
            values: { number: planned.number ?? "", title: planned.title }
          })
        : t(edgeKeys[side === "previous" ? "first" : "last"][unit]);
      return (
        <EdgeButton side={side} label={label} reason={reason} reasonId={`${reasonId}-${side}`} />
      );
    }
    const tip = (
      <span className="grid gap-0.5">
        <span>{neighbourLabel(row, unit, t)}</span>
        {side === "next" && skippedWords ? (
          <span className="font-normal text-secondary-foreground">{skippedWords}</span>
        ) : null}
      </span>
    );
    return (
      <Tooltip label={tip} tone="raised" side="bottom" align="end">
        <Button
          type="button"
          variant="secondary"
          size="compact"
          data-part-neighbour={side}
          onClick={() => go(row.id)}
        >
          {side === "previous" ? <ChevronLeft aria-hidden="true" /> : null}
          {label}
          {side === "next" ? <ChevronRight aria-hidden="true" /> : null}
        </Button>
      </Tooltip>
    );
  };
  return (
    <div
      className="mb-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-2"
      data-part-line=""
    >
      <p className="m-0 flex min-w-0 items-center gap-1.5 text-sm text-secondary-foreground">
        <BookOpen aria-hidden="true" className="size-4 shrink-0" />
        <span className="min-w-0 [overflow-wrap:anywhere]">
          {pieces[0]}
          <button
            type="button"
            onClick={() => go(container.id)}
            className="rounded-sm text-accent underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            {container.title}
          </button>
          {pieces[1]}
        </span>
      </p>
      {neighbours ? (
        <span className="flex shrink-0 gap-2">
          {neighbourButton("previous")}
          {neighbourButton("next")}
        </span>
      ) : null}
    </div>
  );
}
