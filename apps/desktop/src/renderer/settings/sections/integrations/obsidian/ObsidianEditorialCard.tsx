import { Fragment, useEffect, useState } from "react";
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
  const original = row.receipt.comparison?.local ?? "";
  const [text, setText] = useState(original),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(false),
    [asking, setAsking] = useState(false);
  // A merge the person has edited is not dropped by a stray Esc or ×: the dialog asks first.
  const edited = text !== original;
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
  const choices = [
    [
      "local",
      "settingsIntegrations.review.compare.keepLocal",
      "settingsIntegrations.review.compare.keepLocalHelp"
    ],
    [
      "app",
      "settingsIntegrations.review.compare.keepApp",
      "settingsIntegrations.review.compare.keepAppHelp"
    ],
    [
      "manual",
      "settingsIntegrations.review.compare.saveManual",
      "settingsIntegrations.review.compare.saveManualHelp"
    ]
  ] as const;
  const versions = [
    ["base", "settingsIntegrations.review.compare.base"],
    ["local", "settingsIntegrations.review.compare.local"],
    ["app", "settingsIntegrations.review.compare.app"]
  ] as const;
  // The comparison is a modal dialog on `ui/dialog`: focus goes in, stays inside while it is open and
  // returns to the "Review" button that opened it. A click outside never closes it (it holds a form);
  // Esc and the close control wait while a choice is saved, and ask before dropping an edited merge.
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (open || busy) return;
        if (edited) setAsking(true);
        else close();
      }}
    >
      <DialogContent
        t={t as Translator}
        size="lg"
        portal={portal}
        showClose={!busy}
        onPointerDownOutside={(event) => event.preventDefault()}
        title={<span className="[overflow-wrap:anywhere]">{row.path}</span>}
      >
        {asking ? (
          <div
            role="group"
            aria-label={t("settingsIntegrations.review.compare.discardAsk")}
            className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-border-strong bg-soft p-3 text-sm"
          >
            <span className="min-w-0 flex-1 basis-48 font-semibold text-foreground">
              {t("settingsIntegrations.review.compare.discardAsk")}
            </span>
            <span className="flex gap-2">
              <Button variant="secondary" autoFocus onClick={() => setAsking(false)}>
                {t("settingsIntegrations.review.compare.discardKeep")}
              </Button>
              <Button variant="danger-outline" onClick={close}>
                {t("settingsIntegrations.review.compare.discardYes")}
              </Button>
            </span>
          </div>
        ) : null}
        {error && (
          <p role="status" className="m-0 text-sm text-muted-foreground">
            {t("obsidianEditing.stale")}
          </p>
        )}
        <div className="grid gap-3">
          {versions.map(([kind, heading]) => (
            <section key={kind}>
              <h3 className="m-0 mb-2 text-sm font-semibold">{t(heading)}</h3>
              <pre className="m-0 max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-xl border border-border bg-soft p-3 text-xs">
                {row.receipt.comparison?.[kind]}
              </pre>
            </section>
          ))}
        </div>
        <fieldset disabled={busy} className="m-0 border-0 p-0">
          <MarkdownEditor
            id="obsidian-manual-merge"
            label={t("settingsIntegrations.review.compare.editor")}
            t={t as Translator}
            value={text}
            onChange={setText}
            minHeightClass="min-h-48"
          />
        </fieldset>
        {/* Each choice says what it keeps and what it discards, in its own line. */}
        <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4 gap-y-2">
          {choices.map(([choice, label, help]) => (
            <Fragment key={choice}>
              <Button disabled={busy} onClick={() => void resolve(choice)}>
                {t(label)}
              </Button>
              <span className="text-xs text-secondary-foreground [text-wrap:pretty]">
                {t(help)}
              </span>
            </Fragment>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
