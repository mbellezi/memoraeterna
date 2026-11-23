import { useState, type ReactElement, type ReactNode } from "react";
import { Clock3, Loader2, Pencil } from "lucide-react";
import type { Translator } from "@app/i18n";

import { Button } from "../../../../components/ui/button";
import { Kbd } from "../../../../components/ui/kbd";
import { Tooltip } from "../../../../components/ui/tooltip";
import { cn } from "../../../../lib/cn";
import { FittedLabel } from "../../../destinations/explore/FittedLabel";
import type { PartUnit } from "../../import/composer/part-rules";
import {
  rowName,
  rowStateWord,
  stateHelp,
  targetLabel,
  tabKeys,
  writeKey,
  type PartState,
  type PartTarget,
  type WorkbenchCounts,
  type WorkbenchRow
} from "./parts-model";

/**
 * The small pieces the workbench's views share (frames 1a and 2a): the count line, the progress
 * line, the write button with its keycap, a state's glyph and word, and a title that truncates with
 * its full text on hover and focus.
 */

/** "7 de 12 escritos · 1 gerando": the written count first, in the primary ink. */
export function CountLine({
  t,
  counts,
  className
}: {
  t: Translator;
  counts: WorkbenchCounts;
  className?: string;
}) {
  const main = counts.truncated
    ? t("sourcePage.parts.count.truncated", { values: { count: "{written}" } })
    : counts.hasPlan
      ? t("sourcePage.parts.count.withPlan", {
          values: { written: "{written}", total: counts.total }
        })
      : t(
          counts.written === 1
            ? "sourcePage.parts.count.writtenOne"
            : "sourcePage.parts.count.written",
          {
            values: { count: "{written}" }
          }
        );
  const [before, after] = main.includes("{written}") ? main.split("{written}") : [main, ""];
  return (
    <p
      className={cn("m-0 text-sm text-secondary-foreground tabular-nums", className)}
      data-count-line=""
    >
      {before}
      {main.includes("{written}") ? (
        <span className="font-semibold text-foreground">
          {new Intl.NumberFormat(t.locale).format(counts.written)}
        </span>
      ) : null}
      {after}
      {counts.generating > 0 ? (
        <span>
          {" · "}
          {t("sourcePage.parts.count.generating", { values: { count: counts.generating } })}
        </span>
      ) : null}
      {counts.drafts > 0 ? (
        <span>
          {" · "}
          {counts.drafts === 1
            ? t("sourcePage.parts.count.draftOne")
            : t("sourcePage.parts.count.drafts", { values: { count: counts.drafts } })}
        </span>
      ) : null}
    </p>
  );
}

/** Past this many parts the line is one bar, not one segment per part. */
const segmentsMax = 30;

type SegmentKind = "written" | "generating" | "planned" | "draft";

const segmentKind = (row: WorkbenchRow): SegmentKind =>
  row.kind === "planned"
    ? row.draft
      ? "draft"
      : "planned"
    : row.state === "generating"
      ? "generating"
      : "written";

/**
 * The progress line (T237's new piece): a box per part in the list's order, written solid in the
 * source colour, generating striped, a draft dashed, planned outlined; the count line above names
 * each style once ("7 de 12 escritos · 1 gerando · 1 rascunho"). Each box is named by its row
 * ("Capítulo 3, O universo em expansão, pronta") and says it on hover.
 */
export function ProgressLine({
  t,
  unit,
  rows,
  className
}: {
  t: Translator;
  unit: PartUnit;
  rows: readonly WorkbenchRow[];
  className?: string;
}) {
  const shown = rows.filter((row) => row.kind === "part" || row.key !== "draft" || row.draft);
  const kinds = shown.map(segmentKind);
  if (kinds.length === 0) return null;
  if (kinds.length > segmentsMax) {
    const written = kinds.filter((kind) => kind === "written" || kind === "generating").length;
    return (
      <span
        aria-hidden="true"
        className={cn(
          "flex h-1.5 w-full min-w-16 overflow-hidden rounded-full border border-border-strong",
          className
        )}
      >
        <span
          className="h-full bg-object-source"
          style={{ width: `${(written / kinds.length) * 100}%` }}
        />
      </span>
    );
  }
  return (
    <span
      role="list"
      aria-label={t(tabKeys[unit])}
      data-progress-line=""
      className={cn("flex w-full min-w-16 items-center gap-0.5", className)}
    >
      {shown.map((row, index) => {
        const name = rowName(row, unit, t);
        const kind = kinds[index]!;
        return (
          <Tooltip key={index} label={name} side="top">
            <span
              role="listitem"
              aria-label={name}
              data-segment={kind}
              // A taller hit area than the 6 px box, for the hover.
              className="flex h-4 min-w-1 flex-1 items-center"
            >
              <span
                className={cn(
                  "h-1.5 w-full rounded-[1px]",
                  kind === "written" && "bg-object-source",
                  kind === "generating" &&
                    "border border-object-source [background:repeating-linear-gradient(135deg,var(--object-source)_0_2px,transparent_2px_4px)]",
                  kind === "draft" && "border border-dashed border-object-source",
                  kind === "planned" && "border border-border-strong"
                )}
              />
            </span>
          </Tooltip>
        );
      })}
    </span>
  );
}

/** Marks a focus the page puts on a control, so its tip stays closed (G7). */
const quietFocus = "data-quiet-focus";

/** Focuses `element` for the page (a landing), without the tip a person's focus opens. */
export function focusQuietly(element: HTMLElement) {
  element.setAttribute(quietFocus, "");
  element.focus();
}

/**
 * "Escrever capítulo 6" (or "Continuar rascunho do capítulo 6" when its slot holds a draft) with
 * the N keycap and `aria-keyshortcuts` (D47 "Keys": the key is listed on its control).
 * `data-part-write` is the stable hook for journeys and for the container entry that focuses it
 * (T242); `data-number` is the slot it writes, read without the label's words.
 */
export function WriteButton({
  t,
  target,
  unit,
  onWrite,
  variant = "primary",
  className
}: {
  t: Translator;
  target: PartTarget;
  unit: PartUnit;
  onWrite: () => void;
  variant?: "primary" | "secondary";
  className?: string;
}) {
  // G7: a focus the page put here (`focusQuietly`) opens no tip; the person's own hover or Tab does.
  const [tip, setTip] = useState(false);
  return (
    // Above, never below: the container entry lands focus here (T242), and a tip under the button
    // would cover "Planejar pelo sumário" and swallow its click; above lies only text.
    <Tooltip
      label={t("sourcePage.parts.keyTip", { values: { key: writeKey.keycap } })}
      side="top"
      open={tip}
      onOpenChange={(next) => {
        if (next && globalThis.document?.activeElement?.hasAttribute(quietFocus)) return;
        setTip(next);
      }}
    >
      <Button
        type="button"
        onBlur={(event) => event.currentTarget.removeAttribute(quietFocus)}
        onPointerEnter={(event) => event.currentTarget.removeAttribute(quietFocus)}
        variant={variant}
        data-part-write=""
        data-number={target.number ?? undefined}
        aria-keyshortcuts={writeKey.aria}
        onClick={onWrite}
        className={cn("shrink-0", className)}
      >
        {variant === "secondary" ? <Pencil aria-hidden="true" /> : null}
        {targetLabel(target, unit, t)}
        <Kbd aria-hidden="true" tone={variant === "primary" ? "on-solid" : "default"}>
          {writeKey.keycap}
        </Kbd>
      </Button>
    </Tooltip>
  );
}

const stateInk: Record<PartState, string> = {
  ready: "text-secondary-foreground",
  generating: "text-secondary-foreground",
  stored: "text-secondary-foreground",
  queued: "text-secondary-foreground",
  needsYou: "text-warning"
};

function StateGlyph({ state }: { state: PartState }) {
  switch (state) {
    case "ready":
      return <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-success" />;
    case "needsYou":
      return <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-warning" />;
    case "stored":
      return (
        <span
          aria-hidden="true"
          className="size-2 shrink-0 rounded-full border border-secondary-foreground"
        />
      );
    case "queued":
      return <Clock3 aria-hidden="true" className="size-3 shrink-0 text-muted-foreground" />;
    case "generating":
      return (
        <Loader2
          aria-hidden="true"
          className="size-3 shrink-0 text-accent motion-safe:animate-spin"
        />
      );
  }
}

/**
 * A row's state: the glyph and the word at every width (a narrow panel drops only the notes
 * count), and the sentence that explains the word, on hover and as the row's description
 * (`helpId`, which the row names in `aria-describedby`).
 */
export function RowState({
  t,
  unit,
  row,
  helpId,
  why
}: {
  t: Translator;
  unit: PartUnit;
  row: WorkbenchRow;
  helpId: string;
  /** A planned row that waits: why it has no "Escrever" now, after the state's sentence. */
  why?: string;
}) {
  const word = rowStateWord(row, t);
  const help = why ? `${stateHelp(row, unit, t)} ${why}` : stateHelp(row, unit, t);
  const described = (
    <span id={helpId} className="sr-only">
      {help}
    </span>
  );
  if (row.kind === "planned")
    return (
      <>
        {described}
        <Tooltip label={help} tone="raised" side="top">
          <span
            aria-hidden="true"
            data-state-word=""
            className={cn(
              "text-xs leading-5 whitespace-nowrap",
              row.draft || row.next ? "font-semibold text-foreground" : "text-muted-foreground"
            )}
          >
            {word}
          </span>
        </Tooltip>
      </>
    );
  const notes =
    row.state === "generating"
      ? row.noteCount > 0
        ? String(row.noteCount)
        : ""
      : row.state === "ready"
        ? t(row.noteCount === 1 ? "sourcePage.parts.notesOne" : "sourcePage.parts.notes", {
            values: { count: row.noteCount }
          })
        : "";
  return (
    <>
      {described}
      <Tooltip label={help} tone="raised" side="top">
        <span
          aria-hidden="true"
          data-state-word=""
          className={cn("flex items-center gap-1.5 text-xs leading-5", stateInk[row.state])}
        >
          <StateGlyph state={row.state} />
          {/* The state column is as wide as its longest word: a word is never cut. */}
          <span className="whitespace-nowrap">
            {word}
            {notes ? (
              <span className="hidden text-muted-foreground @min-[560px]:inline">{` · ${notes}`}</span>
            ) : null}
          </span>
        </span>
      </Tooltip>
    </>
  );
}

/**
 * A title on one line (the 40 px rhythm), in the width the row leaves it: when it does not fit it is
 * cut at its end after whole words ("Buracos negros não são…", `label-fit.ts`'s end form: a chapter
 * is told apart by its number, so no room goes to its end), never inside a word, and its whole text
 * shows on hover and on the focus of the control that holds it, to the row's side so it covers no
 * neighbour's title; the accessible name always has it whole.
 */
export function FittedTitle({
  title,
  className,
  children
}: {
  title: string;
  className?: string;
  /** The control the tooltip belongs to, given the title node to draw inside it. */
  children: (titleNode: ReactNode) => ReactElement;
}) {
  const [cut, setCut] = useState(false);
  const [open, setOpen] = useState(false);
  const node = (
    <FittedLabel text={title} form="end" className={cn("min-w-0", className)} onCut={setCut} />
  );
  // Always wrapped and always controlled, so the control is never remounted when the cut changes;
  // it opens only while the title is cut.
  return (
    <Tooltip
      label={title}
      tone="raised"
      side="right"
      align="center"
      open={cut && open}
      onOpenChange={setOpen}
    >
      {children(node)}
    </Tooltip>
  );
}
