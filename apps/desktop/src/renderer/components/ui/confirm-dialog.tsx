import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Translator } from "@app/i18n";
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
  /** The status line's words while the action runs, beside the running ring; default `ui.confirm.working`. */
  busyLabel?: string;
  onConfirm: () => ConfirmOutcome | Promise<string | null>;
  /**
   * The action erases or cannot be undone: the confirm button is the danger fill, and the first focus
   * goes to the first field in `children`, or to Cancel when there is none.
   */
  danger?: boolean;
  /** The caller's own work is running: nothing can be pressed and Esc, the scrim and × do not close it. */
  busy?: boolean;
  /** A failure the caller holds (its own work failed); shown where `onConfirm`'s sentence shows. */
  error?: string | null;
  /** False while the children are not filled in well enough to confirm: the action rests at half strength. */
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
  'input:not([disabled]):not([type="hidden"])',
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[role="checkbox"]:not([disabled])',
  '[role="radio"]:not([disabled])',
  '[tabindex]:not([tabindex="-1"])'
].join(", ");

function ConfirmDialogBody({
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

  // A closed dialog forgets its failure and its run (adjusted while rendering, not in an effect).
  const [shownOpen, setShownOpen] = useState(open);
  if (shownOpen !== open) {
    setShownOpen(open);
    if (!open) {
      setFailure(null);
      setRunning(false);
    }
  }
  useEffect(() => {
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
        aria-busy={working || undefined}
        showClose={!working}
        className={className}
        onOpenAutoFocus={(event) => {
          if (!danger) return;
          event.preventDefault();
          const field = bodyRef.current?.querySelector<HTMLElement>(fieldSelector);
          (field ?? cancelRef.current)?.focus();
        }}
      >
        {children !== undefined ? (
          <div ref={bodyRef} className="contents">
            {children}
          </div>
        ) : null}
        {shownFailure ? (
          <p
            role="alert"
            className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 text-sm font-semibold text-foreground [text-wrap:pretty]"
          >
            <SolidTriangle className="mt-0.5 text-danger" />
            <span className="min-w-0">{shownFailure}</span>
          </p>
        ) : null}
        <div className="mt-2 flex flex-wrap items-center justify-end gap-2">
          {/* Always mounted, so a screen reader hears the words when they arrive. */}
          <p
            role="status"
            className="m-0 mr-auto flex min-w-0 items-center gap-2 text-sm text-secondary-foreground"
          >
            {working ? (
              <>
                <RunningRing />
                {busyLabel ?? t("ui.confirm.working")}
              </>
            ) : null}
          </p>
          {/* While working both buttons keep their strength and their focus (`aria-disabled`, not
              `disabled`): a disabled focused button would drop the keyboard out of the dialog's buttons. */}
          <Button
            ref={cancelRef}
            variant="secondary"
            aria-disabled={working || undefined}
            className="aria-disabled:cursor-wait"
            onClick={() => {
              if (!working) onOpenChange(false);
            }}
          >
            {t("shell.actions.cancel")}
          </Button>
          <Button
            variant={danger ? "danger" : "primary"}
            disabled={!working && !canConfirm}
            aria-disabled={working || undefined}
            className="aria-disabled:cursor-wait"
            onClick={() => void proceed()}
          >
            {confirmLabel}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/**
 * The confirmation (D17), merged from the two Settings copies: a modal dialog that names what will
 * happen and what stays, with Cancel first and the action last, named by what it does. `onConfirm`
 * may be async. While it runs (or while `busy`) the footer's status line shows the running ring and
 * the working words (`role="status"`, `aria-busy` on the dialog); both buttons keep their strength
 * and focus but do nothing (`aria-disabled`), × steps out, and Esc and the scrim wait. A failure stays
 * in the dialog as a sentence with the danger triangle (`role="alert"`), focus still on the action,
 * so Enter tries again. The failure clears when the dialog closes or the action runs again; a run
 * that settles after its dialog closed is ignored. `canConfirm={false}` is the other look: the action
 * at half strength. `danger` colours the action with the danger tokens and never gives it the first
 * focus, so Enter never erases by reflex. Always modal.
 */
export function ConfirmDialog(props: ConfirmDialogProps) {
  return <ConfirmDialogBody {...props} modal />;
}

/**
 * Screens only: the same confirmation standing open beside other controls (no scrim, no focus trap),
 * for the forms gallery (`primitives-forms.tsx`), the one importer a test allows. Never product UI.
 */
export function ConfirmDialogStage(props: ConfirmDialogProps) {
  return <ConfirmDialogBody {...props} modal={false} />;
}
