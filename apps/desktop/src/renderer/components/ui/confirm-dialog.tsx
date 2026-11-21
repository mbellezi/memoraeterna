import { useRef, useState, type ReactNode } from "react";
import type { Translator } from "@app/i18n";
import { Button } from "./button";
import { Dialog, DialogContent } from "./dialog";
import { SolidTriangle } from "./solid-glyphs";

/**
 * What `onConfirm` answers:
 * - `null`: it worked, and the dialog closes (`onOpenChange(false)`);
 * - a sentence: it failed; the dialog stays, with that sentence in place, so the person can try again or cancel;
 * - nothing (`undefined`): the caller runs its own work and closes the dialog itself (with `busy` and `error`).
 * A rejected promise counts as a failure with the default sentence (`ui.confirm.failed`).
 */
export type ConfirmOutcome = string | null | undefined | void;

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
  /** The action's name ("Apagar registros"), never "OK". */
  confirmLabel: string;
  /** The confirm button's words while the action runs; default `ui.confirm.working`. */
  busyLabel?: string;
  onConfirm: () => ConfirmOutcome | Promise<ConfirmOutcome>;
  /** The action erases or cannot be undone: the confirm button is the danger fill and Cancel takes the first focus. */
  danger?: boolean;
  /** The caller's own work is running: nothing can be pressed and Esc, the scrim and × do not close it. */
  busy?: boolean;
  /** A failure the caller holds (its own work failed); shown where `onConfirm`'s sentence shows. */
  error?: string | null;
  /** False while the children are not filled in well enough to confirm. */
  canConfirm?: boolean;
  size?: "sm" | "md" | "lg";
  /** Tests and the screens tool render the content in place. */
  portal?: boolean;
  /**
   * False only where the dialog stands open beside other controls (the forms gallery): no scrim, no
   * focus trap. A real confirmation is always modal.
   */
  modal?: boolean;
  className?: string;
}

/**
 * The confirmation (D17), merged from the two Settings copies: a modal dialog that names what will
 * happen and what stays, with Cancel first and the action last, named by what it does. `onConfirm`
 * may be async: while it runs (or while `busy`) both buttons are off, the action says it is working
 * (`aria-busy` on the dialog), × steps out and Esc and the scrim wait; a failure stays in the dialog as a
 * sentence with the danger triangle (`role="alert"`) and the person may try again or cancel. The
 * failure clears when the dialog closes or the action runs again. `danger` colours the action with
 * the danger tokens and puts the first focus on Cancel, so Enter never erases by reflex.
 */
export function ConfirmDialog({
  t,
  open,
  onOpenChange,
  title,
  description,
  children,
  confirmLabel,
  busyLabel,
  onConfirm,
  danger = false,
  busy = false,
  error = null,
  canConfirm = true,
  size = "sm",
  portal = true,
  modal = true,
  className
}: ConfirmDialogProps) {
  const [running, setRunning] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const working = busy || running;
  const shownFailure = failure ?? error;

  // A closed dialog forgets its failure (adjusted while rendering, not in an effect).
  const [shownOpen, setShownOpen] = useState(open);
  if (shownOpen !== open) {
    setShownOpen(open);
    if (!open) setFailure(null);
  }

  const proceed = async () => {
    if (working) return;
    setFailure(null);
    setRunning(true);
    let outcome: ConfirmOutcome;
    try {
      outcome = await onConfirm();
    } catch {
      outcome = t("ui.confirm.failed");
    }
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
        aria-busy={working || undefined}
        showClose={!working}
        className={className}
        onOpenAutoFocus={(event) => {
          if (!danger) return;
          event.preventDefault();
          cancelRef.current?.focus();
        }}
      >
        {children}
        {shownFailure ? (
          <p
            role="alert"
            className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 text-sm font-semibold text-foreground [text-wrap:pretty]"
          >
            <SolidTriangle className="mt-0.5 text-danger" />
            <span className="min-w-0">{shownFailure}</span>
          </p>
        ) : null}
        <div className="mt-2 flex flex-wrap justify-end gap-2">
          <Button
            ref={cancelRef}
            variant="secondary"
            disabled={working}
            onClick={() => onOpenChange(false)}
          >
            {t("shell.actions.cancel")}
          </Button>
          <Button
            variant={danger ? "danger" : "primary"}
            disabled={working || !canConfirm}
            onClick={() => void proceed()}
          >
            {working ? (busyLabel ?? t("ui.confirm.working")) : confirmLabel}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
