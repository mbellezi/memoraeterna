import { useRef, type ReactNode } from "react";
import type { Translator } from "@app/i18n";

import { Button } from "../../../components/ui/button";
import { Dialog, DialogContent } from "../../../components/ui/dialog";
import { Skeleton, skeletonDelayMs, useAfterDelay } from "../../../components/ui/skeleton";
import { cn } from "../../../lib/cn";
import type { DeleteSnapshot } from "./source-delete";
import { goesLines, nothingMade, staysLines, type DeleteLine } from "./source-panel-model";

/**
 * The confirmation before a source is deleted (design record 5.11, 5.12). It names the source, lists
 * what goes with it with the counts the page already read (the parts inside it are counted while it
 * opens), and what stays. Cancel has the focus, Esc and the scrim cancel, and the destructive button
 * is last on the right. A failed call is told in place, once, and the dialog stays open. It carries
 * its own `data-surface` and `data-state`, as the other overlays do.
 */

export type DeleteDialogState = "loading" | "empty" | "error" | "success";

/** The state the dialog reports: the failure first, then the count still running, then nothing made. */
export function deleteDialogState(snapshot: DeleteSnapshot): DeleteDialogState {
  if (snapshot.phase === "failed") return "error";
  if (snapshot.parts.status === "loading") return "loading";
  return snapshot.plan && nothingMade(snapshot.plan, snapshot.parts) ? "empty" : "success";
}

function Bullet() {
  return (
    <span aria-hidden="true" className="mt-2 size-1 flex-none rounded-full bg-border-strong" />
  );
}

function Line({ line }: { line: DeleteLine }) {
  const shown = useAfterDelay(line.counting ? skeletonDelayMs : 0);
  if (line.id === "edited")
    return (
      <li className="pl-3 text-xs text-secondary-foreground [text-wrap:pretty]">{line.text}</li>
    );
  return (
    <li className="flex min-h-5 items-start gap-2.5 text-sm text-foreground [text-wrap:pretty]">
      <Bullet />
      {line.counting ? (
        <span role="status" className="min-w-0 flex-1 pt-1">
          <span className="sr-only">{line.text}</span>
          {shown ? <Skeleton className="h-3.5 w-3/5" /> : null}
        </span>
      ) : (
        <span className="min-w-0">{line.text}</span>
      )}
    </li>
  );
}

function Group({
  heading,
  children,
  className
}: {
  heading: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("grid gap-1.5", className)}>
      <h3 className="m-0 text-xs font-semibold text-secondary-foreground">{heading}</h3>
      <ul className="m-0 grid list-none gap-1 p-0">{children}</ul>
    </section>
  );
}

export function SourceDeleteDialog({
  t,
  snapshot,
  onCancel,
  onConfirm,
  onAcknowledge,
  returnFocus,
  portal = true
}: {
  t: Translator;
  snapshot: DeleteSnapshot;
  onCancel: () => void;
  onConfirm: () => void;
  onAcknowledge: () => void;
  /** Where the focus goes when the dialog closes: the overflow that opened it. */
  returnFocus?: () => void;
  /** Tests render the content in place. */
  portal?: boolean;
}) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  const { phase, plan, parts } = snapshot;
  if (phase === "closed" || !plan) return null;
  const working = phase === "deleting";
  const warned = phase === "warned";

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (next || working) return;
        if (warned) onAcknowledge();
        else onCancel();
      }}
    >
      <DialogContent
        t={t}
        size="md"
        portal={portal}
        title={
          warned
            ? t("sourcePage.delete.warned.title")
            : t("sourcePage.delete.title", { values: { title: plan.title } })
        }
        description={warned ? t("sourcePage.delete.warned.body") : t("sourcePage.delete.intro")}
        onOpenAutoFocus={(event) => {
          // Cancel is the default: the destructive button is never the one Enter reaches first.
          event.preventDefault();
          cancelRef.current?.focus();
        }}
        onCloseAutoFocus={(event) => {
          if (!returnFocus) return;
          event.preventDefault();
          returnFocus();
        }}
      >
        <div
          data-surface="source-delete"
          data-state={deleteDialogState(snapshot)}
          className="grid gap-4"
        >
          {warned ? null : (
            <>
              <Group heading={t("sourcePage.delete.goes.heading")}>
                {goesLines(plan, parts, t).map((line) => (
                  <Line key={line.id} line={line} />
                ))}
              </Group>
              <Group heading={t("sourcePage.delete.stays.heading")}>
                {staysLines(plan, t).map((text) => (
                  <li
                    key={text}
                    className="flex items-start gap-2.5 text-sm text-foreground [text-wrap:pretty]"
                  >
                    <Bullet />
                    <span className="min-w-0">{text}</span>
                  </li>
                ))}
              </Group>
              {phase === "failed" ? (
                <p role="alert" className="m-0 text-sm text-danger [text-wrap:pretty]">
                  {t("sourcePage.delete.failed")}
                </p>
              ) : null}
            </>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            {warned ? (
              <Button ref={cancelRef} variant="secondary" onClick={onAcknowledge}>
                {t("shell.actions.close")}
              </Button>
            ) : (
              <>
                <Button ref={cancelRef} variant="secondary" disabled={working} onClick={onCancel}>
                  {t("shell.actions.cancel")}
                </Button>
                <Button variant="danger" disabled={working} onClick={onConfirm}>
                  {working ? t("sourcePage.delete.deleting") : t("sourcePage.delete.confirm")}
                </Button>
              </>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
