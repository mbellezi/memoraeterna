import type { CSSProperties, ReactNode } from "react";
import { X } from "lucide-react";
import type { Translator } from "@app/i18n";

import { Button } from "../../../../components/ui/button";
import { Tooltip } from "../../../../components/ui/tooltip";
import { cn } from "../../../../lib/cn";
import { libraryConfig } from "./library-config";
import { countLine, noteCounts, placeOf, type LibraryModel } from "./library-model";
import { AreaSwatch } from "./library-panel";

/**
 * What the whole-library lens lays over and under its canvas (F7): the corner controls, the hover
 * card, the first-time strip, the globe's "inside" chip and the status line's chips. Each is quiet,
 * non-modal and says in words what the picture does; none takes the focus from the canvas.
 */

/** A raised chip over the canvas: the app's surface with its strong boundary. */
const overlayChip =
  "pointer-events-auto rounded-md border border-border-strong bg-surface shadow-[var(--shadow-pop)]";

/** One of the canvas's corner controls (fit, zoom in, zoom out, the strip again), named on hover. */
export function CanvasControl({
  label,
  shortcut,
  onClick,
  children,
  pressed,
  ...data
}: {
  label: string;
  /** The key that does the same, written as text ("Home"). */
  shortcut?: string;
  onClick: () => void;
  children: ReactNode;
  pressed?: boolean;
} & { [key: `data-${string}`]: string }) {
  return (
    <Tooltip label={label} side="left" {...(shortcut ? { shortcut } : {})}>
      <Button
        type="button"
        variant="secondary"
        size="icon"
        aria-label={label}
        {...(shortcut ? { "aria-keyshortcuts": shortcut } : {})}
        {...(pressed !== undefined ? { "aria-pressed": pressed } : {})}
        {...data}
        onClick={onClick}
      >
        {children}
      </Button>
    </Tooltip>
  );
}

/** Where the hover card stands: beside a note (`at`, in the canvas's CSS pixels) or docked in its corner. */
export type HoverPlace =
  { kind: "near"; x: number; y: number; width: number; height: number } | { kind: "docked" };

/**
 * The note under the pointer (or the keyboard's cursor), in words: its title, its ramo and its
 * counts. Beside the note, never over it: to its right, or to its left near the canvas's right edge,
 * held inside the canvas's height. Non-modal, it takes no pointer and no focus.
 */
export function HoverCard({
  t,
  model,
  colours,
  node,
  place
}: {
  t: Translator;
  model: LibraryModel;
  colours: readonly string[];
  node: number;
  place: HoverPlace;
}) {
  const note = model.data.nodes[node]!;
  const where = placeOf(model, node);
  const counts = noteCounts(model, node);
  const { offsetPx, flipPx, topRoomPx } = libraryConfig.hoverCard;
  let style: CSSProperties | undefined;
  if (place.kind === "near") {
    const top = Math.min(Math.max(place.y, topRoomPx / 2), place.height - topRoomPx / 2);
    style =
      place.x + flipPx < place.width
        ? { left: place.x + offsetPx, top, transform: "translateY(-50%)" }
        : { right: place.width - place.x + offsetPx, top, transform: "translateY(-50%)" };
  }
  return (
    <div
      role="tooltip"
      data-library-hover={note.id}
      data-library-hover-place={place.kind}
      style={style}
      className={cn(
        "pointer-events-none z-10 grid max-w-60 gap-0.5 px-3 py-2 text-xs",
        overlayChip,
        place.kind === "near" ? "absolute" : "relative"
      )}
    >
      <span className="text-sm font-semibold text-foreground [overflow-wrap:break-word]">
        {note.label}
      </span>
      <span className="flex min-w-0 items-center gap-1.5 text-secondary-foreground">
        <AreaSwatch colour={colours[where.area.index]} hue={where.area.hue} size="sm" />
        <span className="min-w-0 [overflow-wrap:break-word]">{where.area.title}</span>
      </span>
      <span className="tabular-nums text-muted-foreground">
        {countLine(t, counts.connections, counts.suggestions)}
      </span>
    </div>
  );
}

/**
 * The first-time strip at the foot of the canvas: the three moves that are not obvious (and, on the
 * globe, its two), until the person puts it away; the canvas's "?" brings it back.
 */
export function TeachStrip({
  t,
  globe,
  onDismiss
}: {
  t: Translator;
  globe: boolean;
  onDismiss: () => void;
}) {
  return (
    <div className="pointer-events-none absolute inset-x-3 bottom-3 z-10 flex justify-center">
      <section
        aria-label={t("mapLibrary.teach.label")}
        data-library-teach=""
        className={cn(
          "flex max-w-full min-w-0 items-center gap-3 py-1.5 pl-3 pr-1.5 text-xs text-foreground",
          overlayChip
        )}
      >
        <p className="m-0 min-w-0 [text-wrap:pretty]">
          {t("mapLibrary.teach.notes")}
          {globe ? ` · ${t("mapLibrary.teach.globe")}` : ""}
        </p>
        <Button
          variant="ghost"
          size="sm"
          className="shrink-0"
          data-library-teach-dismiss=""
          onClick={onDismiss}
        >
          {t("mapLibrary.teach.dismiss")}
        </Button>
      </section>
    </div>
  );
}

/** "Dentro do globo · perto de {ramo}", with the way out ("Ver o globo inteiro"). */
export function InsideChip({
  t,
  area,
  onOut
}: {
  t: Translator;
  /** The ramo nearest the eye, or null. */
  area: string | null;
  onOut: () => void;
}) {
  return (
    <div
      role="status"
      data-library-inside=""
      className={cn(
        "flex min-w-0 max-w-full flex-wrap items-center gap-x-3 gap-y-1 py-1 pl-3 pr-1 text-xs text-secondary-foreground",
        overlayChip
      )}
    >
      <span className="min-w-0">
        {area === null
          ? t("mapLibrary.inside.here")
          : t("mapLibrary.inside.near", { values: { area } })}
      </span>
      <Button variant="secondary" size="sm" data-library-inside-out="" onClick={onOut}>
        {t("mapLibrary.inside.out")}
      </Button>
    </div>
  );
}

/** One chip of the status line: what the picture holds now, and its undo when it has one. */
export interface StatusChip {
  id: string;
  words: string;
  /** Its undo: the words on its button and, when they need more, the button's name. */
  action?: { label: string; name?: string };
}

/**
 * The line under the canvas: a row of quiet chips (the pins, the ramo in focus, the highlight, the
 * arranging, the read's cut), each with its undo. Empty when there is nothing to say: its height is
 * kept, so the canvas never jumps as a chip comes and goes.
 */
export function StatusChips({
  t,
  chips,
  onAction
}: {
  t: Translator;
  chips: readonly StatusChip[];
  /** A chip's undo pressed, by the chip's id. */
  onAction: (id: string) => void;
}) {
  return (
    <div
      aria-label={t("mapLibrary.status.label")}
      role="group"
      data-library-status=""
      className="flex min-h-7 min-w-0 flex-wrap items-center gap-2"
    >
      {chips.map((chip) => (
        <span
          key={chip.id}
          data-library-chip={chip.id}
          className="inline-flex min-h-7 min-w-0 items-center gap-2 rounded-md border border-border px-2 text-xs text-secondary-foreground"
        >
          <span className="min-w-0 [overflow-wrap:break-word]">{chip.words}</span>
          {chip.action ? (
            <button
              type="button"
              aria-label={chip.action.name ?? chip.action.label}
              data-library-chip-action={chip.id}
              onClick={() => onAction(chip.id)}
              className="focus-ring inline-flex shrink-0 items-center gap-1 rounded-sm font-semibold text-accent hover:underline"
            >
              <X aria-hidden="true" className="size-3" />
              {chip.action.label}
            </button>
          ) : null}
        </span>
      ))}
    </div>
  );
}
