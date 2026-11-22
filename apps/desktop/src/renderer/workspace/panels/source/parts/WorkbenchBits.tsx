import { useLayoutEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import { Clock3, Loader2, Pencil } from "lucide-react";
import type { Translator } from "@app/i18n";

import { Button } from "../../../../components/ui/button";
import { Kbd } from "../../../../components/ui/kbd";
import { Tooltip } from "../../../../components/ui/tooltip";
import { cn } from "../../../../lib/cn";
import type { PartUnit } from "../../import/composer/part-rules";
import {
  rowStateWord,
  targetLabel,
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
  const main = counts.hasPlan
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
    <p className={cn("m-0 text-sm text-secondary-foreground tabular-nums", className)}>
      {before}
      {main.includes("{written}") ? (
        <span className="font-semibold text-foreground">{counts.written}</span>
      ) : null}
      {after}
      {counts.generating > 0 ? (
        <span>
          {" · "}
          {t("sourcePage.parts.count.generating", { values: { count: counts.generating } })}
        </span>
      ) : null}
    </p>
  );
}

/** Past this many parts the line is one bar, not one segment per part. */
const segmentsMax = 30;

/**
 * The progress line (T237's new piece): a segment per part in the list's order, written solid in
 * the source colour, generating striped and outlined, planned outlined. Decorative: the count line
 * says it in words.
 */
export function ProgressLine({
  rows,
  className
}: {
  rows: readonly WorkbenchRow[];
  className?: string;
}) {
  const kinds = rows
    .filter((row) => row.kind === "part" || row.key !== "draft")
    .map((row) =>
      row.kind === "planned" ? "planned" : row.state === "generating" ? "generating" : "written"
    );
  if (kinds.length === 0) return null;
  if (kinds.length > segmentsMax) {
    const written = kinds.filter((kind) => kind !== "planned").length;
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
      aria-hidden="true"
      data-progress-line=""
      className={cn("flex w-full min-w-16 gap-0.5", className)}
    >
      {kinds.map((kind, index) => (
        <span
          // Segments are positions in the list; nothing reorders them while drawn.
          key={index}
          className={cn(
            "h-1.5 min-w-1 flex-1 rounded-[1px]",
            kind === "written" && "bg-object-source",
            kind === "generating" &&
              "border border-object-source [background:repeating-linear-gradient(135deg,var(--object-source)_0_2px,transparent_2px_4px)]",
            kind === "planned" && "border border-border-strong"
          )}
        />
      ))}
    </span>
  );
}

/**
 * "Escrever capítulo 6" (or "Continuar capítulo 6" when its slot holds a draft) with the N keycap
 * and `aria-keyshortcuts` (D47 "Keys": the key is listed on its control). `data-part-write` is the
 * stable hook for journeys and for the container entry that focuses it (T242).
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
  return (
    <Button
      type="button"
      variant={variant}
      data-part-write=""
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

/** A row's state: the glyph and the word, and the notes after a written part's word. */
export function RowState({ t, row }: { t: Translator; row: WorkbenchRow }) {
  const word = rowStateWord(row, t);
  if (row.kind === "planned")
    return (
      <span
        className={cn(
          "truncate text-xs",
          row.draft || row.next ? "font-semibold text-foreground" : "text-muted-foreground"
        )}
      >
        {word}
      </span>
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
    <span className={cn("flex min-w-0 items-center gap-1.5 text-xs", stateInk[row.state])}>
      <StateGlyph state={row.state} />
      <span className="hidden min-w-0 truncate @min-[440px]:inline">
        {word}
        {notes ? <span className="text-muted-foreground">{` · ${notes}`}</span> : null}
      </span>
    </span>
  );
}

/**
 * A title on one line (the 40 px rhythm): when it does not fit it ends in "…" and its full text
 * shows on hover and on the focus of the control that holds it (the person's own text, the one
 * thing that may be cut).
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
  const ref = useRef<HTMLSpanElement>(null);
  const [cut, setCut] = useState(false);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node || typeof ResizeObserver === "undefined") return undefined;
    const measure = () => setCut(node.scrollWidth > node.clientWidth + 0.5);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [title]);
  const node = (
    <span ref={ref} className={cn("min-w-0 truncate", className)}>
      {title}
    </span>
  );
  const control = children(node);
  return cut ? (
    <Tooltip label={title} tone="raised" side="top" align="start">
      {control}
    </Tooltip>
  ) : (
    control
  );
}
