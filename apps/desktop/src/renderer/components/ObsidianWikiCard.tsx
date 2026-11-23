import { FileWarning } from "lucide-react";
import type { MessageKey, Translator } from "@app/i18n";
import { Button } from "./ui/button";
import { Dialog, DialogContent } from "./ui/dialog";
import { Meter } from "./ui/meter";
/**
 * The parts of the Obsidian projection review that Settings > Integrations draws (`ObsidianReview`):
 * the files that failed, the delivery progress and the three-way diff. The old card that held them
 * left with the old Settings (T166).
 */
type Status = Awaited<ReturnType<typeof window.app.obsidian.wikiStatus>>;
type Diff = Awaited<ReturnType<typeof window.app.obsidian.wikiDiff>>;
type Conflict = Status["conflicts"][number];
const errorKeys = ["conflict", "binding", "paused", "limit", "format", "write"] as const;
/** The message of a failed job or file, from the error key it carries. */
const errorMessage = (error: string | null): MessageKey =>
  `obsidianWiki.errors.${errorKeys.find((key) => error?.includes(key)) ?? "write"}`;
/** A file the projection could not write and that has nothing to review (too large, invalid). */
export const isFailedFile = (row: Conflict) =>
  row.status === "error" && /errors\.(limit|format|binding)/.test(row.error ?? "");
/** Files the projection could not write, each by its vault path and why; nothing when none. */
export function ObsidianFailedFiles({ t, failed }: { t: Translator; failed: Conflict[] }) {
  if (!failed.length) return null;
  return (
    <section aria-labelledby="obsidian-failed-title" className="grid gap-2">
      <h4 id="obsidian-failed-title" className="flex items-center gap-2 text-sm font-medium">
        <FileWarning size={16} className="text-danger" aria-hidden="true" />
        {t("obsidianWiki.failedTitle")}
      </h4>
      <ul className="grid gap-2">
        {failed.map((row) => (
          <li key={row.id} className="grid min-w-0 gap-1 rounded-xl bg-soft p-3">
            <span className="break-words text-xs">{row.relative_path}</span>
            <span className="text-xs text-muted-foreground">
              {t(
                row.error?.includes("limit") ? "obsidianWiki.fileTooLarge" : errorMessage(row.error)
              )}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
/** Where the paged delivery stands: files delivered of the pass's total, and any that failed. */
export function DeliveryProgress({
  t,
  delivery,
  quiet = false
}: {
  t: Translator;
  delivery: NonNullable<Status["delivery"]>;
  /** Muted and small, for a line that sits under a title of its own (Settings › Integrations). */
  quiet?: boolean;
}) {
  const values = {
    delivered: delivery.delivered,
    total: delivery.total,
    failed: delivery.failed
  };
  const key: MessageKey =
    delivery.state === "running"
      ? "obsidianWiki.deliveryRunning"
      : delivery.state === "done"
        ? "obsidianWiki.deliveryDone"
        : "obsidianWiki.deliveryStopped";
  return (
    <div className="grid gap-1" data-testid="obsidian-delivery">
      <p
        role="status"
        aria-live="polite"
        className={quiet ? "m-0 text-xs text-muted-foreground" : "text-sm"}
      >
        {t(key, { values })}
        {delivery.failed > 0 && (
          <span className="ml-2 text-danger">{t("obsidianWiki.deliveryFailed", { values })}</span>
        )}
      </p>
      {delivery.state === "running" && delivery.total > 0 && (
        <Meter
          label={t("obsidianWiki.deliveryLabel")}
          hideLabel
          value={Math.min(delivery.delivered, delivery.total)}
          max={delivery.total}
          valueText={t("import.progress.percent", {
            values: {
              percent: Math.floor(
                (100 * Math.min(delivery.delivered, delivery.total)) / delivery.total
              )
            }
          })}
        />
      )}
    </div>
  );
}
export function ProjectionDiff({
  t,
  diff,
  busy,
  active,
  error,
  onClose,
  onRecover
}: {
  error: MessageKey | null;
  t: Translator;
  diff: Diff;
  busy: boolean;
  active: boolean;
  onClose: () => void;
  onRecover: () => void;
}) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent t={t} title={diff.relativePath} size="xl" portal>
        <p className="m-0 text-sm text-muted-foreground">{t("obsidianWiki.recoveryHint")}</p>
        {error && (
          <p role="alert" className="m-0 text-sm text-danger">
            {t(error)}
          </p>
        )}
        <div className="grid gap-3 lg:grid-cols-3">
          {(["base", "local", "proposed"] as const).map((kind) => (
            <section key={kind} className="min-w-0">
              <h3 className="mb-2 text-sm font-semibold">{t(`obsidianWiki.${kind}`)}</h3>
              <pre className="max-h-[50vh] overflow-auto whitespace-pre-wrap break-words rounded-xl border border-border bg-surface p-3 text-xs">
                {diff[kind]}
              </pre>
            </section>
          ))}
        </div>
        <Button disabled={busy || !active} onClick={onRecover}>
          {t("obsidianWiki.recover")}
        </Button>
      </DialogContent>
    </Dialog>
  );
}
