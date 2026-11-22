import { useEffect, useRef, type ReactNode } from "react";
import { AlertTriangle } from "lucide-react";
import type { MessageKey, Translator } from "@app/i18n";

import type { DuplicateCandidate, DuplicatePolicy } from "../../../../../shared/ipc";
import { cn } from "../../../../lib/cn";
import { RadioGroup } from "../../../../components/ui/radio-group";
import { isSaveAnotherKey, isSubmitKey } from "../import-model";
import type { SaveIntent } from "./composer-save";

/** The duplicate choices, the new source first and preselected (D46: `ignore` only when chosen). */
const choices: ReadonlyArray<{ value: DuplicatePolicy; label: MessageKey }> = [
  { value: "version", label: "import.composer.duplicateNew" },
  { value: "update", label: "import.composer.duplicateUpdate" },
  { value: "ignore", label: "import.composer.duplicateKeep" }
];

/**
 * The duplicate found on save (D46, frame 5e): a warning band over the footer's actions, in the
 * composer's words, with its three choices. Nothing is saved until the person saves again with a
 * choice; the focus lands on "Salvar como nova fonte", preselected, so ⌘↵ confirms it, and Esc goes
 * back to the text with nothing saved.
 */
export function DuplicateStrip({
  t,
  candidate,
  policy,
  onPolicy,
  onBack,
  onSubmit
}: {
  t: Translator;
  candidate: DuplicateCandidate;
  policy: DuplicatePolicy;
  onPolicy: (policy: DuplicatePolicy) => void;
  onBack: () => void;
  /** ⌘↵ or ⌘⇧↵ on a choice (the radio keeps Enter to itself, so the band hands the key on). */
  onSubmit: (intent: SaveIntent) => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    root.current?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')?.focus();
    // When the band appears, not on every choice.
  }, [candidate.id]);
  const found = t("import.composer.duplicateFound", { values: { title: candidate.title } });
  return (
    <div
      ref={root}
      data-composer-duplicate=""
      className="grid gap-2 border-b border-border bg-warning-soft px-(--top-pl) py-2.5 text-sm text-foreground"
      onKeyDownCapture={(event) => {
        const intent = isSubmitKey(event.nativeEvent)
          ? "open"
          : isSaveAnotherKey(event.nativeEvent)
            ? "another"
            : null;
        if (intent === null) return;
        event.preventDefault();
        event.stopPropagation();
        onSubmit(intent);
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        onBack();
      }}
    >
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-1">
        <p
          role="status"
          className="m-0 flex min-w-0 flex-1 items-start gap-2 [&>svg]:mt-0.5 [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-warning"
        >
          <AlertTriangle aria-hidden="true" />
          <span className="min-w-0 [overflow-wrap:anywhere]">{found}</span>
        </p>
        <span className="text-xs text-secondary-foreground">
          {t("import.composer.nothingSaved")}
        </span>
      </div>
      <RadioGroup<DuplicatePolicy>
        label={t("import.composer.duplicateChoice")}
        hideLabel
        orientation="horizontal"
        value={policy}
        onValueChange={onPolicy}
        options={choices.map((choice) => ({ value: choice.value, label: t(choice.label) }))}
        className="pl-6"
      />
      <p className="m-0 pl-6 text-xs text-secondary-foreground">
        {t("import.composer.duplicateHint")}
      </p>
    </div>
  );
}

/**
 * The composer's footer (D46, frames 5b-5e, 6a, 11c): an optional band (the duplicate found), a
 * status row (left what just happened, in a polite live region; right the session's saves and the
 * draft's state) and the actions row (the mode chip and the cost line on the left, the key hint
 * and the buttons on the right). The key hint gives way first in a narrow panel.
 */
export function ComposerFooter({
  band,
  event,
  eventTone = "neutral",
  aside,
  start,
  hint,
  actions
}: {
  band?: ReactNode;
  event?: ReactNode;
  eventTone?: "neutral" | "warning";
  aside?: ReactNode;
  start?: ReactNode;
  hint?: ReactNode;
  actions: ReactNode;
}) {
  return (
    <footer className="shrink-0 border-t border-border bg-background">
      {band}
      <div
        className={cn(
          "flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-1 px-(--top-pl) text-sm",
          event || aside ? "border-b border-border py-2" : "py-0",
          eventTone === "warning" && event ? "bg-warning-soft" : null
        )}
      >
        <p
          role="status"
          aria-live="polite"
          className={cn(
            "m-0 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 [&_svg]:size-4 [&_svg]:shrink-0",
            eventTone === "warning"
              ? "text-foreground [&_svg]:text-warning"
              : "text-secondary-foreground [&_svg]:text-accent"
          )}
        >
          {event}
        </p>
        {/* One row when it fits (frames 5a/5b/5d); wrapped, the aside starts at the left edge too,
            under the event. */}
        {aside ? (
          <p className="m-0 flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 text-xs text-secondary-foreground">
            {aside}
          </p>
        ) : null}
      </div>
      {/* One height in every state: in a narrow panel the tallest (the cost line under the chip)
          sets it and the chip keeps its place at the top, so neither the chip nor the buttons move
          when the cost line is short enough to sit beside the chip (r3). */}
      <div className="flex min-h-19 flex-wrap items-center justify-between gap-x-4 gap-y-2 px-(--top-pl) py-2.5 @[64rem]/import:min-h-14">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1 self-start text-xs text-secondary-foreground @[64rem]/import:self-center">
          {start}
        </div>
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-x-3 gap-y-2">
          {hint ? (
            <span className="hidden text-xs text-secondary-foreground @[64rem]/import:inline">
              {hint}
            </span>
          ) : null}
          <div className="flex flex-wrap items-center justify-end gap-2">{actions}</div>
        </div>
      </div>
    </footer>
  );
}
