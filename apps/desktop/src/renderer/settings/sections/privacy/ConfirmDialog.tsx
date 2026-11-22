import type { ReactNode } from "react";
import type { Translator } from "@app/i18n";

import { ConfirmDialog as SharedConfirmDialog } from "../../../components/ui/confirm-dialog";

/**
 * A shim over the shared `ui/confirm-dialog` (D17), kept only because `PrivacyRows.tsx` still calls
 * it by these props and that file is a chain file (spec section 8: T236, then T239, then T219's last
 * link). The step before something that cannot be undone: the destructive action, Cancel first, the
 * working words on the dialog's status line. When the chain's last link edits `PrivacyRows.tsx`, its
 * three callers pass `description`, `busyLabel`, `danger` and a `<p>` child to the shared dialog
 * directly and this file is deleted.
 */
export function ConfirmDialog({
  t,
  open,
  onOpenChange,
  title,
  body,
  warn,
  confirmLabel,
  workingLabel,
  onConfirm,
  portal = true
}: {
  t: Translator;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  body: ReactNode;
  /** The line that says it cannot be undone, in the dialog's body. */
  warn?: string;
  confirmLabel: string;
  workingLabel: string;
  /** `null` when it worked (the dialog closes) or the sentence that says what went wrong. */
  onConfirm: () => Promise<string | null>;
  /** Tests and the screens tool render the content in place. */
  portal?: boolean;
}) {
  return (
    <SharedConfirmDialog
      t={t}
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description={body}
      confirmLabel={confirmLabel}
      busyLabel={workingLabel}
      onConfirm={onConfirm}
      portal={portal}
      size="sm"
      danger
    >
      {warn ? <p className="m-0 text-sm font-semibold text-foreground">{warn}</p> : undefined}
    </SharedConfirmDialog>
  );
}
