import { useEffect, useState } from "react";
import { FileWarning } from "lucide-react";
import type { MessageKey, Translator } from "@app/i18n";
import { ReadProblem } from "../../../SettingControls";
import { Button } from "../../../../components/ui/button";
import { Dialog, DialogContent } from "../../../../components/ui/dialog";
import { MarkdownEditor } from "../../../../components/reading/MarkdownEditor";
import { followEditorialConflicts } from "./obsidian-followers";
type Conflict = Awaited<ReturnType<typeof window.app.obsidian.editorialConflicts>>[number];
/** Rows a parent already follows (Settings › Integrations counts them while the card is closed). */
export interface EditorialFeed {
  rows: Conflict[] | null;
  failed: boolean;
  refresh: () => void;
}

/**
 * `heading` is the embedded use (Settings › Integrations): the card sits under a title of its own,
 * takes the quiet heading, has no icon or divider, and draws nothing while no edit waits.
 */
export function ObsidianEditorialCard({
  t,
  feed,
  heading
}: {
  t: (key: MessageKey) => string;
  feed?: EditorialFeed;
  heading?: string;
}) {
  const [ownRows, setOwnRows] = useState<Conflict[] | null>(null),
    [selected, setSelected] = useState<Conflict | null>(null),
    [ownReadFailed, setOwnReadFailed] = useState(false),
    [sendFailed, setSendFailed] = useState(false);
  const rows = feed ? feed.rows : ownRows;
  // A failed read and a failed comparison are two different things, each said in its own words.
  const readFailed = feed ? feed.failed : ownReadFailed;
  const refresh = () =>
    feed
      ? feed.refresh()
      : window.app.obsidian
          .editorialConflicts()
          .then((value) => {
            setOwnRows(value);
            setOwnReadFailed(false);
          })
          .catch(() => setOwnReadFailed(true));
  // One read now, and one after each editorial projection or end of a sync (D16); no timer.
  const followed = feed === undefined;
  useEffect(
    () =>
      followed
        ? followEditorialConflicts(
            () => window.app,
            (value) => {
              setOwnRows(value);
              setOwnReadFailed(false);
            },
            () => setOwnReadFailed(true)
          )
        : undefined,
    [followed]
  );
  if (heading !== undefined && !readFailed && !sendFailed && !rows?.length && !selected)
    return null;
  return (
    <section
      className={heading === undefined ? "grid gap-3 border-t border-border pt-4" : "grid gap-2"}
    >
      {heading === undefined ? (
        <h4 className="flex items-center gap-2 font-medium">
          <FileWarning size={16} />
          {t("obsidianEditing.review")}
        </h4>
      ) : (
        <h4 className="m-0 text-sm font-medium text-foreground">{heading}</h4>
      )}
      {readFailed && (
        <ReadProblem
          t={t}
          message={t("settingsIntegrations.review.pluginReadFailed")}
          onRetry={refresh}
        />
      )}
      {sendFailed && (
        <p role="status" className="text-sm text-muted-foreground">
          {t("obsidianEditing.deliveryError")}
        </p>
      )}
      {rows === null ? (
        readFailed ? null : (
          <p>{t("obsidianWiki.loading")}</p>
        )
      ) : rows.length ? (
        rows.map((row) => (
          <div key={row.id} className="flex items-center gap-3 rounded-xl bg-soft p-3">
            <span className="min-w-0 flex-1 break-words text-sm">
              {row.path}
              {row.receipt.status === "deleted" && (
                <span className="ml-2 text-warning">{t("obsidianEditing.deleted")}</span>
              )}
            </span>
            <Button
              onClick={() => {
                setSendFailed(false);
                void window.app.obsidian
                  .editorialComparison(row.id)
                  .then((receipt) => setSelected({ ...row, receipt }))
                  .catch(() => setSendFailed(true));
              }}
            >
              {t("obsidianWiki.review")}
            </Button>
          </div>
        ))
      ) : (
        <p className="text-sm text-muted-foreground">{t("obsidianEditing.empty")}</p>
      )}
      {selected && (
        <EditorialComparison
          t={t}
          row={selected}
          close={() => setSelected(null)}
          complete={() => {
            setSelected(null);
            void refresh();
          }}
        />
      )}
    </section>
  );
}
function EditorialComparison({
  row,
  t,
  close,
  complete,
  portal = true
}: {
  row: Conflict;
  t: (key: MessageKey) => string;
  close: () => void;
  complete: () => void;
  /** Tests and the screens tool render the content in place. */
  portal?: boolean;
}) {
  const [text, setText] = useState(row.receipt.comparison?.local ?? ""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(false);
  async function resolve(choice: "local" | "app" | "manual") {
    setBusy(true);
    setError(false);
    try {
      await window.app.obsidian.resolveEditorial({
        id: row.id,
        choice,
        content: text,
        currentRevision: row.receipt.revision,
        expectedLocal:
          row.receipt.status === "deleted" ? null : (row.receipt.comparison?.local ?? "")
      });
      complete();
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }
  // The comparison is a modal dialog on `ui/dialog`: focus goes in, stays inside while it is open and
  // returns to the "Review" button that opened it; Esc and the close control wait while a choice is saved.
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogContent
        t={t as Translator}
        size="lg"
        portal={portal}
        showClose={!busy}
        title={<span className="[overflow-wrap:anywhere]">{row.path}</span>}
      >
        {error && (
          <p role="status" className="m-0 text-sm text-muted-foreground">
            {t("obsidianEditing.stale")}
          </p>
        )}
        <div className="grid gap-3">
          {(["base", "local", "app"] as const).map((kind) => (
            <section key={kind}>
              <h3 className="m-0 mb-2 text-sm font-semibold">{t(`obsidianEditing.${kind}`)}</h3>
              <pre className="m-0 max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-xl border border-border bg-soft p-3 text-xs">
                {row.receipt.comparison?.[kind]}
              </pre>
            </section>
          ))}
        </div>
        <fieldset disabled={busy} className="m-0 border-0 p-0">
          <MarkdownEditor
            id="obsidian-manual-merge"
            label={t("obsidianEditing.manual")}
            t={t as Translator}
            value={text}
            onChange={setText}
            minHeightClass="min-h-48"
          />
        </fieldset>
        <div className="flex flex-wrap gap-2">
          {(["local", "app", "manual"] as const).map((choice) => (
            <Button key={choice} disabled={busy} onClick={() => void resolve(choice)}>
              {t(
                choice === "local"
                  ? "obsidianEditing.keepLocal"
                  : choice === "app"
                    ? "obsidianEditing.keepApp"
                    : "obsidianEditing.manual"
              )}
            </Button>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
