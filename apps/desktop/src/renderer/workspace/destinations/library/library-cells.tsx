import { Fragment, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Circle } from "lucide-react";
import type { Translator } from "@app/i18n";

import { RunningRing, SolidCheck, SolidTriangle } from "../../../components/ui/solid-glyphs";
import { ObjectKindGlyph, objectKindTextClass } from "../../../components/ui/glyphs";
import { Tooltip } from "../../../components/ui/tooltip";
import { cn } from "../../../lib/cn";
import { isSingular } from "../../../lib/plural";
import type { LibraryRow } from "../../../../shared/ipc-library";
import type { QuestionListItemView } from "../../../../shared/ipc-questions";
import {
  formatAdded,
  placeView,
  questionStatusKeys,
  questionStatusTones,
  scopeLabel,
  sourceMeta,
  sourceMetaForms,
  statusView,
  type StatusTone
} from "./library-model";
import { useFittedLines } from "../fitted-lines";

/**
 * What a row of the Library shows in each column (design record §7.3). A title is the person's own
 * text: it ends in a tail ellipsis when it does not fit, with the whole title on hover and on
 * keyboard focus; every other word is the app's (`libraryTable`).
 */

export interface CellState {
  /** The row has keyboard focus. */
  focused: boolean;
}

/** The text runs past its lines (or, for one unbroken word, past its width). */
const overflows = (element: HTMLElement) =>
  element.scrollHeight > element.clientHeight + 1 || element.scrollWidth > element.clientWidth + 1;

/**
 * At most `lines` lines that wrap between words and end in "…" after a whole word when the text
 * does not fit (gate U2: `truncate` cut inside a word); the whole text shows in a tooltip on hover
 * and focus.
 */
export function TruncatedText({
  text,
  focused,
  className,
  lines = 1,
  marker
}: {
  text: string;
  focused: boolean;
  className?: string;
  lines?: 1 | 2;
  /** A data attribute naming the text, for the tests. */
  marker?: string;
}) {
  const node = useRef<HTMLSpanElement>(null);
  const [cut, setCut] = useState(false);
  const [hover, setHover] = useState(false);
  // Measured when the row takes focus; a hover measures at the moment it opens.
  useLayoutEffect(() => {
    const element = node.current;
    if (element && focused) setCut(overflows(element));
  }, [focused, text]);
  const tooltip = (
    <span
      ref={node}
      {...(marker ? { [`data-${marker}`]: "" } : {})}
      className={cn(
        "block min-w-0 [overflow-wrap:normal]",
        lines === 2 ? "line-clamp-2" : "line-clamp-1",
        className
      )}
    >
      {text}
    </span>
  );
  return (
    <Tooltip
      label={text}
      side="top"
      open={hover || (focused && cut)}
      onOpenChange={(open) => {
        const element = node.current;
        setHover(open && element !== null && overflows(element));
      }}
    >
      {tooltip}
    </Tooltip>
  );
}

const toneGlyph: Readonly<Record<StatusTone, () => ReactNode>> = {
  success: () => <SolidCheck className="text-success" />,
  running: () => <RunningRing />,
  warning: () => <SolidTriangle className="text-warning" />,
  danger: () => <SolidTriangle className="text-danger" />,
  idle: () => (
    <Circle
      aria-hidden="true"
      className="size-4 shrink-0 text-muted-foreground [stroke-dasharray:3_3]"
    />
  )
};

const toneWord: Readonly<Record<StatusTone, string>> = {
  success: "text-foreground",
  running: "text-foreground",
  warning: "text-warning",
  danger: "text-danger",
  idle: "text-foreground"
};

/** The first of `forms` (longest first) that fits `room` px; the shortest when none does. */
export function fitMetaForm(
  forms: readonly string[],
  measure: (text: string) => number,
  room: number
): string {
  return forms.find((form) => measure(form) <= room) ?? forms[forms.length - 1] ?? "";
}

/**
 * The meta line under a title: the first of `forms` that fits beside the note count (`tail`, kept
 * whole), so the authors step down by whole names and never end on ",…"; the full text is the
 * tooltip. Until the box is laid out, and where nothing measures, the first form shows and the CSS
 * tail ellipsis is the last resort.
 */
function MetaLine({
  forms,
  full,
  tail
}: {
  forms: readonly string[];
  full: string;
  tail: string | null;
}) {
  const after = tail === null ? "" : ` · ${tail}`;
  const { box, lines } = useFittedLines(`${forms.join("\n")}\n${after}`, (measure, width) => [
    fitMetaForm(forms, measure, width - measure(after))
  ]);
  return (
    <span
      ref={box}
      title={forms.length > 1 ? full : undefined}
      className="flex min-w-0 text-xs leading-5 text-muted-foreground"
    >
      <span className="min-w-0 truncate">{lines?.[0] ?? forms[0]}</span>
      {tail === null ? null : <span className="shrink-0 whitespace-pre">{after}</span>}
    </span>
  );
}

/**
 * The title cell of a source: glyph, title, then the type and the authors. The title takes two lines
 * in the comfortable density and one in the compact one, cut only after a whole word. When the
 * Notas column is dropped (the compact tier), the meta line ends with the note count, kept whole
 * while the authors give way (gate U2, fifth reading).
 */
export function SourceTitleCell({
  t,
  row,
  cell,
  lines = 1,
  notesInMeta = false
}: {
  t: Translator;
  row: LibraryRow;
  cell: CellState;
  lines?: 1 | 2;
  notesInMeta?: boolean;
}) {
  const title = row.title.trim() === "" ? t("panelFrame.untitled") : row.title;
  const notes =
    notesInMeta && row.noteCount > 0
      ? t(
          isSingular(t.locale, row.noteCount)
            ? "libraryTable.peek.notesOne"
            : "libraryTable.peek.notesMany",
          {
            values: { count: new Intl.NumberFormat(t.locale).format(row.noteCount) }
          }
        )
      : null;
  return (
    <div className="flex min-w-0 items-start gap-2">
      <ObjectKindGlyph
        kind="source"
        size={16}
        className={cn("mt-0.5", objectKindTextClass.source)}
      />
      <div className="min-w-0">
        <TruncatedText
          text={title}
          lines={lines}
          marker="source-title"
          focused={cell.focused}
          className="text-sm leading-5 font-medium text-foreground"
        />
        <MetaLine forms={sourceMetaForms(t, row)} full={sourceMeta(t, row)} tail={notes} />
      </div>
    </div>
  );
}

/** "Lugar na árvore": the last two crumbs; "provável:" and dashed when tentative; "Sem lugar". */
export function PlaceCell({ t, row }: { t: Translator; row: LibraryRow }) {
  const place = placeView(row.place);
  if (place.kind === "none")
    return (
      <span className="inline-flex items-center gap-1.5 text-xs leading-5 text-secondary-foreground">
        <Circle aria-hidden="true" className="size-3 shrink-0 text-muted-foreground" />
        {t("libraryTable.place.none")}
      </span>
    );
  const tentative = place.kind === "tentative";
  // One inline flow of at most two lines (the row's height). A crumb's name wraps between its words,
  // so one long name takes the second line instead of running past the column's edge, where the
  // clamp would slice a letter (gate U2); only the glyph, the "…" and a separator stay bound to the
  // first word after them, so no line ends on a lone "›" or "…" and no glyph stands alone.
  const separator = (
    <>
      <span aria-hidden="true" className="text-muted-foreground">
        ›
      </span>{" "}
    </>
  );
  const titles = place.crumbs.map((crumb) =>
    crumb.title === "" ? t("panelFrame.ribbon.untitled") : crumb.title
  );
  const whole = `${place.deeper ? "… › " : ""}${titles.join(" › ")}`;
  return (
    <span
      title={tentative ? `${whole}\n${t("libraryTable.place.tentativeHint")}` : whole}
      className="line-clamp-2 min-w-0 text-sm leading-5 [overflow-wrap:normal] text-secondary-foreground"
    >
      {tentative ? (
        <span className="mr-1 text-xs whitespace-nowrap text-muted-foreground">
          {t("libraryTable.place.tentative")}
        </span>
      ) : null}
      {place.crumbs.map((crumb, index) => {
        const nameClass = cn(
          tentative && "border-b border-dashed border-border-strong",
          crumb.title === "" && "italic"
        );
        const [first = "", ...rest] = (titles[index] ?? "").split(" ");
        return (
          <Fragment key={crumb.id}>
            {index > 0 ? " " : null}
            <span data-place-lead="" className="whitespace-nowrap">
              {index > 0 ? separator : null}
              {index === 0 ? (
                <>
                  <ObjectKindGlyph
                    kind="topic"
                    size={12}
                    className={cn("mr-1 inline-block align-[-1px]", objectKindTextClass.topic)}
                  />
                  {place.deeper ? (
                    <>
                      <span aria-hidden="true">…</span>
                      {separator}
                    </>
                  ) : null}
                </>
              ) : null}
              <span className={nameClass}>{first}</span>
            </span>
            {rest.length > 0 ? <span className={nameClass}>{` ${rest.join(" ")}`}</span> : null}
          </Fragment>
        );
      })}
    </span>
  );
}

/** "Estado": the glyph and the word, with a second line when it needs you, is blocked or stored only. */
export function StateCell({
  t,
  row,
  onGenerate
}: {
  t: Translator;
  row: LibraryRow;
  /** "Gerar notas" on a source stored without notes: opens it where the notes are made. */
  onGenerate: () => void;
}) {
  const state = statusView(row);
  return (
    <div className="min-w-0">
      <span className="flex min-w-0 items-center gap-1.5 text-sm leading-5">
        {toneGlyph[state.tone]()}
        <span className={cn("min-w-0 [text-wrap:pretty]", toneWord[state.tone])}>
          {t(state.word)}
        </span>
      </span>
      {state.detail === null ? null : state.status === "storedOnly" ? (
        <button
          type="button"
          aria-label={t("libraryTable.actions.generateFor", { values: { title: row.title } })}
          onClick={(event) => {
            event.stopPropagation();
            onGenerate();
          }}
          className={cn(
            "block max-w-full truncate rounded-sm text-left text-xs leading-5 text-accent",
            "hover:text-accent-hover hover:underline focus-visible:outline-2",
            "focus-visible:outline-offset-2 focus-visible:outline-accent"
          )}
        >
          {t(state.detail)}
        </button>
      ) : (
        <span className="block text-xs leading-5 text-muted-foreground [text-wrap:pretty]">
          {t(state.detail)}
        </span>
      )}
    </div>
  );
}

export const NotesCell = ({ count }: { count: number }) => (
  <span className="text-sm leading-5 text-foreground">{count === 0 ? "—" : count}</span>
);

/**
 * A count that may be unknown: a dash while there is none to say (null: a question with no stored
 * answer), else the number itself, zero included (an answer that cites nothing says 0).
 */
export const CountCell = ({ count }: { count: number | null }) => (
  <span className="text-sm leading-5 text-foreground tabular-nums">
    {count === null ? "—" : count}
  </span>
);

export function DateCell({ t, iso, now }: { t: Translator; iso: string; now: Date }) {
  return (
    <span className="block text-sm leading-5 text-muted-foreground">
      {formatAdded(t, iso, now)}
    </span>
  );
}

/** The title cell of a question: glyph, the words, then what it was asked about. */
export function QuestionTitleCell({
  t,
  question,
  titles,
  cell
}: {
  t: Translator;
  question: QuestionListItemView;
  titles: ReadonlyMap<string, string | null>;
  cell: CellState;
}) {
  return (
    <div className="flex min-w-0 items-start gap-2">
      <ObjectKindGlyph
        kind="question"
        size={16}
        className={cn("mt-0.5", objectKindTextClass.question)}
      />
      <div className="min-w-0">
        <TruncatedText
          text={question.text}
          focused={cell.focused}
          className="text-sm leading-5 font-medium text-foreground"
        />
        <span className="block truncate text-xs leading-5 text-muted-foreground">
          {scopeLabel(t, question.scope, titles)}
        </span>
      </div>
    </div>
  );
}

export function QuestionStateCell({
  t,
  question
}: {
  t: Translator;
  question: QuestionListItemView;
}) {
  const tone = questionStatusTones[question.status];
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-sm leading-5">
      {toneGlyph[tone]()}
      <span className={cn("min-w-0 [text-wrap:pretty]", toneWord[tone])}>
        {t(questionStatusKeys[question.status])}
      </span>
    </span>
  );
}
