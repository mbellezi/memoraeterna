import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { Translator } from "@app/i18n";
import { cn } from "../../lib/cn";
import { Button } from "./button";
import { Dialog, DialogContent } from "./dialog";
import { RunningRing, SolidTriangle } from "./solid-glyphs";

/**
 * What a synchronous `onConfirm` answers:
 * - `null`: it worked, and the dialog closes (`onOpenChange(false)`);
 * - a sentence: it failed; the dialog stays, with that sentence in place, so the person can try again or cancel;
 * - nothing: the caller runs its own work and closes the dialog itself (with `busy` and `error`).
 * An async `onConfirm` must answer `null` or a sentence: a promise of nothing does not type-check,
 * so an `async` handler that forgets to answer cannot leave the dialog open and silent. A rejected
 * promise or a throw counts as a failure with the default sentence (`ui.confirm.failed`).
 */
export type ConfirmOutcome = string | null | void;

export interface ConfirmDialogProps {
  t: Translator;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The question, named by what happens ("Apagar 12 registros?"). */
  title: string;
  /** What goes and what stays. */
  description?: ReactNode;
  /** What the person fills in or reads before confirming (a field, a scope list). */
  children?: ReactNode;
  /** The action's name ("Apagar registros"), never "OK"; it stays on the button while the action runs. */
  confirmLabel: string;
  /** The way out's name when "Cancelar" would be ambiguous ("Manter" a draft); default `shell.actions.cancel`. */
  cancelLabel?: string;
  /**
   * The status line's words while the action runs, beside the running ring; default `ui.confirm.working`.
   * A short phrase: the line has the dialog's width above the buttons, and a longer one wraps there.
   */
  busyLabel?: string;
  onConfirm: () => ConfirmOutcome | Promise<string | null>;
  /**
   * The action erases or cannot be undone: the confirm button is the danger fill, and the first focus
   * goes to the first field in `children` that can take it (not disabled, also by a `<fieldset
   * disabled>`; in a radio group, the chosen radio), or to Cancel when there is none or the focus did
   * not land. Fields that render after the dialog opens do not take the first focus; Cancel does.
   */
  danger?: boolean;
  /** The caller's own work is running: nothing can be pressed and Esc, the scrim and × do not close it. */
  busy?: boolean;
  /**
   * The caller is still preparing (counting what the action would touch): the ring and these words on
   * the status line, where the working words show; the action waits in the disabled look through
   * `canConfirm`. Cancel, Esc and × still close. While the action runs, its working words win.
   */
  pending?: string | null;
  /** A failure the caller holds (its own work failed); shown where `onConfirm`'s sentence shows. */
  error?: string | null;
  /** False while the children are not filled in well enough to confirm: the action takes the disabled look and keeps the focus. */
  canConfirm?: boolean;
  /**
   * The width: `sm` (384 px, the default) for a question and a sentence; `md` for a form or a list in
   * `children`. The Settings copies this replaces map so: privacy's dialogs keep `sm`; diagnostics'
   * (its default was `md`: the prune form, the task history) pass `size="md"`.
   */
  size?: "sm" | "md" | "lg";
  /** Tests and the screens tool render the content in place. */
  portal?: boolean;
  className?: string;
}

/** What a field in `children` looks like to the first focus of a danger confirmation. */
const fieldSelector = [
  'input:not([type="hidden"])',
  "select",
  "textarea",
  '[role="checkbox"]',
  '[role="radio"]',
  '[tabindex]:not([tabindex="-1"])'
].join(", ");

/**
 * The field a danger confirmation focuses first: disabled ones are skipped (also inside a disabled
 * fieldset, which leaves no attribute on the field), and in a radio group with a chosen radio only
 * that one counts, as it is the group's tab stop.
 */
function firstField(body: HTMLElement | null): HTMLElement | undefined {
  if (!body) return undefined;
  return [...body.querySelectorAll<HTMLElement>(fieldSelector)].find(
    (el) =>
      !el.matches(":disabled") &&
      !el.closest('fieldset[disabled], [aria-hidden="true"], [inert]') &&
      (el.getAttribute("role") !== "radio" ||
        el.getAttribute("aria-checked") === "true" ||
        !el.closest('[role="radiogroup"]')?.querySelector('[role="radio"][aria-checked="true"]'))
  );
}

function ConfirmDialogBody({
  t,
  open,
  onOpenChange,
  title,
  description,
  children,
  confirmLabel,
  cancelLabel,
  busyLabel,
  onConfirm,
  danger = false,
  busy = false,
  pending,
  error = null,
  canConfirm = true,
  size = "sm",
  portal = true,
  className,
  modal
}: ConfirmDialogProps & { modal: boolean }) {
  const [running, setRunning] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  // Each opening is a session; a run that settles after its session closed does nothing.
  const sessionRef = useRef(0);
  const working = busy || running;
  const shownFailure = failure ?? error;
  const statusWords = working ? (busyLabel ?? t("ui.confirm.working")) : (pending ?? null);

  // Opening and closing both start clean: no failure, no run (adjusted while rendering, not in an effect).
  const [shownOpen, setShownOpen] = useState(open);
  if (shownOpen !== open) {
    setShownOpen(open);
    setFailure(null);
    setRunning(false);
  }
  // The session ends inside the commit that closes the dialog, so no settling run can slip between
  // the closed render and the bump (a passive effect would wait until after paint).
  useLayoutEffect(() => {
    if (!open) sessionRef.current += 1;
  }, [open]);

  const proceed = async () => {
    if (working || !canConfirm) return;
    const session = sessionRef.current;
    setFailure(null);
    setRunning(true);
    let outcome: ConfirmOutcome;
    try {
      outcome = await onConfirm();
    } catch {
      outcome = t("ui.confirm.failed");
    }
    if (session !== sessionRef.current) return;
    setRunning(false);
    if (typeof outcome === "string") setFailure(outcome);
    else if (outcome === null) onOpenChange(false);
  };

  return (
    <Dialog
      open={open}
      modal={modal}
      onOpenChange={(next) => {
        if (working) return;
        onOpenChange(next);
      }}
    >
      <DialogContent
        t={t}
        title={title}
        {...(description ? { description } : {})}
        size={size}
        portal={portal}
        // Not `aria-busy`: assistive technology may hold back the status line's words under it.
        // lib/close-panel.ts reads this flag to swallow Cmd-W while the action runs.
        data-busy={working ? "true" : undefined}
        showClose={!working}
        className={className}
        onOpenAutoFocus={(event) => {
          // The stage stands among other controls: it never takes the page's focus (or scroll).
          if (!modal) {
            event.preventDefault();
            return;
          }
          if (!danger) return;
          event.preventDefault();
          const field = firstField(bodyRef.current);
          field?.focus();
          // Landing inside counts: a radio group's root hands its focus on to the chosen radio.
          if (!field?.contains(document.activeElement)) cancelRef.current?.focus();
        }}
      >
        {children !== undefined ? (
          <div ref={bodyRef} className="contents">
            {children}
          </div>
        ) : null}
        {/* The footer's first row says what is going on: the failure, or the status line (preparing
            or working). The status line keeps its height while empty, and a one-line failure takes
            that same row, so the buttons sit at one offset in ready, preparing, working and failed;
            long words wrap in their row, never into the buttons' row. */}
        {/* A flex column, not a grid: a grid row would ignore the empty line's negative margin. */}
        <div className="flex min-w-0 flex-col gap-2">
          {shownFailure ? (
            <p
              role="alert"
              className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 text-sm font-semibold text-foreground [text-wrap:pretty]"
            >
              <SolidTriangle className="mt-0.5 text-danger" />
              <span className="min-w-0">{shownFailure}</span>
            </p>
          ) : null}
          {/* Always mounted, so a screen reader hears the words when they arrive. */}
          <p
            role="status"
            className={cn(
              "m-0 flex min-w-0 items-center gap-2 text-sm text-secondary-foreground",
              // The failure takes the reserved row; an empty line beside it gives back its gap too.
              !shownFailure ? "min-h-5" : statusWords === null ? "-mt-2" : null
            )}
          >
            {statusWords !== null ? (
              <>
                <RunningRing />
                <span className="min-w-0 [text-wrap:balance]">{statusWords}</span>
              </>
            ) : null}
          </p>
          <div className="flex min-w-0 flex-wrap justify-end gap-2">
            {/* While working both buttons keep their strength and their focus (`busy`: `aria-disabled`,
              the wait cursor, a press does nothing). When the form does not allow the action, it takes
              the disabled look as `unavailable` (`aria-disabled`, not `disabled`): a natively disabled
              button that holds the focus drops it to the page when a run ends with `canConfirm` false. */}
            <Button
              ref={cancelRef}
              variant="secondary"
              busy={working}
              onClick={() => {
                if (!working) onOpenChange(false);
              }}
            >
              {cancelLabel ?? t("shell.actions.cancel")}
            </Button>
            <Button
              variant={danger ? "danger" : "primary"}
              busy={working}
              unavailable={!working && !canConfirm}
              onClick={() => void proceed()}
            >
              {confirmLabel}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/**
 * The confirmation (D17), merged from the two Settings copies: a modal dialog that names what will
 * happen and what stays, with Cancel first and the action last, named by what it does. `onConfirm`
 * may be async. While it runs (or while `busy`) the footer's status line shows the running ring and
 * the working words (`role="status"`, `data-busy` on the dialog); both buttons keep their strength
 * and focus but do nothing (`aria-disabled`), × steps out, and Esc and the scrim wait. A failure stays
 * in the dialog as a sentence with the danger triangle (`role="alert"`), focus still on the action,
 * so Enter tries again. The failure clears when the dialog opens or closes or the action runs again;
 * a run that settles after its dialog closed is ignored. `canConfirm={false}` is the other look: the
 * action in the disabled look (soft fill, dashed edge, `aria-disabled`, so it keeps a focus it already
 * had); with `pending` the status line also says what is still being prepared. `danger` colours the
 * action with the danger tokens and never gives it the first focus, so Enter never erases by reflex.
 * Always modal.
 */
export function ConfirmDialog(props: ConfirmDialogProps) {
  return <ConfirmDialogBody {...props} modal />;
}

/**
 * Screens only: the same confirmation standing open beside other controls (no scrim, no focus trap,
 * no first focus, so several can stand on one page), for the forms gallery (`primitives-forms.tsx`), the one importer a test allows. Never product UI.
 */
export function ConfirmDialogStage(props: ConfirmDialogProps) {
  return <ConfirmDialogBody {...props} modal={false} />;
}
