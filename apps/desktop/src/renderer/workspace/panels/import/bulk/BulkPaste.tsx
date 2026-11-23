import {
  createContext,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode
} from "react";
import { flushSync } from "react-dom";
import {
  AlertTriangle,
  Ban,
  Check,
  ChevronRight,
  ClipboardPaste,
  FileText,
  LoaderCircle
} from "lucide-react";
import type { MessageKey, Translator } from "@app/i18n";

import { Button } from "../../../../components/ui/button";
import { Kbd } from "../../../../components/ui/kbd";
import { Textarea } from "../../../../components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "../../../../components/ui/toggle-group";
import { cn } from "../../../../lib/cn";
import { useWriterRoute } from "../../../../lib/writer-route";
import { modeCopy } from "../../../add/add-model";
import { AddFlowContext } from "../../../add/use-add-flow";
import type { WorkbenchRow } from "../../source/parts/parts-model";
import type { WorkbenchContainer } from "../../source/parts/workbench-controller";
import { ModeChip } from "../composer/ModeChip";
import type { PartContainer } from "../composer/part-context";
import { partKindOf, type PartUnit, type SiblingPart } from "../composer/part-rules";
import { useImportOptions } from "../import-options";
import { bulkRows, bulkTally, saveBulk, type BulkRow, type RowStatus } from "./bulk-model";
import { countWords, splitByHeadings } from "./heading-split";

/**
 * "Colar vários capítulos" (D47 A3, frames 6a and 6b), in the parts tab's place: paste a text, see
 * it cut at its headings into the parts that will be created (numbers, titles, "do plano", words,
 * pages), join the text before the first heading to the first part or leave it out, and "Criar N
 * capítulos" (⌘↵) saves them under the container with Add's mode. A partial failure keeps every row
 * where it is, says which were saved and why the first refused one was not, and "Tentar de novo"
 * sends only the rest. The session is kept per container while the window lives, so leaving and
 * coming back finds the same rows and their states.
 */

export interface BulkSeed {
  /** Screens only: the text as if pasted (the screens tool types no text). */
  text: string;
  joinLead?: boolean;
  /** Screens only: row states by row index, as a partial failure leaves them. */
  statuses?: Readonly<Record<number, RowStatus>>;
  /** Screens only: the parts tab opens on the paste once its list is read. */
  open?: boolean;
}

/** Screens and DOM tests only: what the paste opens with, given around the screen's page. */
export const BulkSeedContext = createContext<BulkSeed | null>(null);

interface Session {
  text: string;
  joinLead: boolean;
  level: number | null;
  statuses: Record<string, RowStatus>;
}

/** The paste per container while the window lives (its rows' states included). */
const sessions = new Map<string, Session>();

const byUnit = (base: string, unit: PartUnit) => `${base}.${unit}` as MessageKey;

function listText(items: readonly string[], locale: string): string {
  try {
    return new Intl.ListFormat(locale, { style: "long", type: "conjunction" }).format(items);
  } catch {
    return items.join(", ");
  }
}

export function BulkPaste({
  t,
  unit,
  container,
  rows: written,
  head,
  onSaved,
  onClose
}: {
  t: Translator;
  unit: PartUnit;
  container: WorkbenchContainer;
  /** The workbench's rows: the written parts a paste is checked against. */
  rows: readonly WorkbenchRow[];
  /** The count and progress line over the paste (frame 6a keeps them). */
  head: ReactNode;
  /** Parts were made: the list reads again. */
  onSaved: () => void;
  onClose: (created: number) => void;
}) {
  const id = useId();
  const seed = useContext(BulkSeedContext);
  const kept = sessions.get(container.id);
  const [text, setText] = useState(() => seed?.text ?? kept?.text ?? "");
  const [view, setView] = useState<"text" | "preview">(() =>
    seed?.text || kept?.text ? "preview" : "text"
  );
  const [joinLead, setJoinLead] = useState(() => seed?.joinLead ?? kept?.joinLead ?? false);
  const [level, setLevel] = useState<number | null>(() => kept?.level ?? null);
  const [statuses, setStatuses] = useState<Record<string, RowStatus>>(() => kept?.statuses ?? {});
  const [saving, setSaving] = useState(false);
  const [processFailed, setProcessFailed] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const root = useRef<HTMLElement>(null);

  const { ready: writerReady } = useWriterRoute(true);
  const addFlow = useContext(AddFlowContext);
  const { options, chooseMode } = useImportOptions(writerReady, addFlow);
  const readiness =
    writerReady === null
      ? ({ status: "loading" } as const)
      : ({ status: "ready", writer: writerReady } as const);
  const modeName = t(
    modeCopy(
      options.mode === "secondBrain" && readiness.status === "ready" && !readiness.writer
        ? "searchable"
        : options.mode,
      readiness
    ).name
  );

  const kind = partKindOf(container.type)!;
  const parts: SiblingPart[] = useMemo(
    () =>
      written.flatMap((row) =>
        row.kind === "part"
          ? [{ id: row.id, title: row.title, number: row.number, firstPage: row.firstPage }]
          : []
      ),
    [written]
  );
  const split = useMemo(() => splitByHeadings(text, level ?? undefined), [text, level]);
  const rows = useMemo(
    () =>
      bulkRows({
        split,
        joinLead,
        kind,
        plan: container.plan?.entries ?? null,
        parts
      }),
    [split, joinLead, kind, container.plan, parts]
  );
  // A screen's seeded states land on its rows by index.
  const [seeded] = useState(() => seed?.statuses);
  const shown: Record<string, RowStatus> = useMemo(() => {
    if (!seeded) return statuses;
    const out: Record<string, RowStatus> = { ...statuses };
    rows.forEach((row) => {
      const status = seeded[row.index];
      if (status && !out[row.key]) out[row.key] = status;
    });
    return out;
  }, [statuses, seeded, rows]);
  const tally = bulkTally(rows, shown);
  const attempted = tally.toCreate.some(
    (row) => shown[row.key] && shown[row.key]!.kind !== "pending"
  );
  const canSave = !saving && tally.missing.length > 0;

  useEffect(() => {
    sessions.set(container.id, { text, joinLead, level, statuses });
  }, [container.id, text, joinLead, level, statuses]);

  useEffect(() => {
    if (view === "text") field.current?.focus();
    else root.current?.querySelector<HTMLElement>("[data-bulk-save]")?.focus();
    // Where the paste opens only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const partContainer: PartContainer = {
    id: container.id,
    title: container.title,
    type: container.type,
    language: container.language,
    updatedAt: container.updatedAt,
    descriptor: container.descriptor,
    plan: container.plan?.entries ?? null
  };

  async function save() {
    if (!canSave) return;
    setSaving(true);
    setProcessFailed(false);
    const result = await saveBulk(
      window.app,
      { container: partContainer, parts, rows, mode: options.mode, statuses: shown },
      (key, status) => setStatuses((current) => ({ ...current, [key]: status }))
    );
    setSaving(false);
    if (result.created.length > 0) onSaved();
    setProcessFailed(result.processed === "failed");
    const after = bulkTally(rows, result.statuses);
    if (after.missing.length === 0 && result.processed !== "failed") {
      sessions.delete(container.id);
      onClose(after.saved.length);
    }
  }

  const close = () => {
    if (saving) return;
    // Nothing saved yet: the paste is not kept. A partial save keeps its rows for "Tentar de novo".
    if (!attempted) sessions.delete(container.id);
    onClose(0);
  };

  const numbers = tally.toCreate.map((row) => row.number).filter((n): n is string => Boolean(n));
  const kicker = !attempted
    ? numbers.length > 0
      ? t(
          tally.toCreate.length === 1
            ? byUnit("import.bulk.willCreateOne", unit)
            : byUnit("import.bulk.willCreate", unit),
          { values: { count: tally.toCreate.length, numbers: listText(numbers, t.locale) } }
        )
      : t(
          tally.toCreate.length === 1
            ? byUnit("import.bulk.willCreateOneBare", unit)
            : byUnit("import.bulk.willCreateBare", unit),
          { values: { count: tally.toCreate.length } }
        )
    : tally.missing.length === 0
      ? t(byUnit("import.bulk.allSaved", unit), { values: { count: tally.saved.length } })
      : t(
          byUnit(
            tally.missing.length === 1 ? "import.bulk.someSavedOne" : "import.bulk.someSaved",
            unit
          ),
          {
            values: {
              saved: tally.saved.length,
              total: tally.toCreate.length,
              count: tally.missing.length,
              missing: listText(
                tally.missing.map((row) => row.number ?? row.title),
                t.locale
              )
            }
          }
        );
  const failedRow = tally.failed;
  const failedStatus = failedRow ? shown[failedRow.key] : undefined;
  const status =
    failedRow && failedStatus?.kind === "failed"
      ? t(byUnit("import.bulk.partial", unit), {
          values: {
            saved: tally.saved.length,
            total: tally.toCreate.length,
            part: failedRow.number ?? failedRow.title,
            reason: t(failedStatus.reason)
          }
        })
      : processFailed
        ? t("import.bulk.processFailed")
        : view === "preview" && tally.toCreate.length === 0 && rows.length > 0
          ? t(byUnit("import.bulk.nothingNew", unit))
          : view === "preview" && rows.length === 0 && text.trim()
            ? t("import.bulk.noHeadings")
            : null;
  const headingsMark = "#".repeat(split.level ?? 1);

  return (
    <section
      ref={root}
      className="max-w-[37.5rem]"
      data-bulk={attempted ? "attempted" : view}
      aria-labelledby={`${id}-title`}
      onKeyDown={(event) => {
        if (event.key === "Escape" && !saving) {
          event.preventDefault();
          close();
        } else if (
          event.key === "Enter" &&
          (event.metaKey || event.ctrlKey) &&
          !event.shiftKey &&
          !event.nativeEvent.isComposing
        ) {
          event.preventDefault();
          void save();
        }
      }}
    >
      <h3 id={`${id}-title`} className="sr-only">
        {t(byUnit("import.bulk.open", unit))}
      </h3>
      {head}
      {view === "text" ? (
        <div className="grid gap-2">
          <label
            htmlFor={`${id}-text`}
            className="text-xs font-semibold tracking-wide text-muted-foreground uppercase"
          >
            {t(byUnit("import.bulk.pasteLabel", unit))}
          </label>
          <Textarea
            ref={field}
            id={`${id}-text`}
            data-bulk-text=""
            rows={10}
            value={text}
            aria-describedby={`${id}-hint`}
            onChange={(event) => {
              setStatuses({});
              setText(event.target.value);
            }}
            onPaste={() =>
              // The preview follows the pasted text; the field it replaces hands the focus to the
              // create button, so ⌘↵ creates (the field leaving would drop it on the body).
              window.requestAnimationFrame(() => {
                flushSync(() => setView("preview"));
                root.current?.querySelector<HTMLElement>("[data-bulk-save]")?.focus();
              })
            }
            className="text-sm leading-6"
          />
          <p id={`${id}-hint`} className="m-0 text-sm text-secondary-foreground [text-wrap:pretty]">
            {t(byUnit("import.bulk.pasteHint", unit))}
          </p>
          {text.trim() ? (
            <Button
              type="button"
              variant="link"
              size="sm"
              className="-ml-2.5 justify-self-start"
              onClick={() => setView("preview")}
            >
              {t("import.bulk.preview")}
            </Button>
          ) : null}
        </div>
      ) : (
        <div className="grid gap-3">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-lg border border-border px-3 py-2 text-sm">
            <span className="flex min-w-0 items-center gap-2 text-secondary-foreground">
              <ClipboardPaste aria-hidden="true" className="size-4 shrink-0" />
              <span className="font-semibold text-foreground">
                {t(byUnit("import.bulk.open", unit))}
              </span>
              <span aria-hidden="true">·</span>
              <span>
                {t(split.parts.length === 1 ? "import.bulk.pastedOne" : "import.bulk.pasted", {
                  values: {
                    words: new Intl.NumberFormat(t.locale).format(countWords(text)),
                    count: split.parts.length,
                    mark: headingsMark
                  }
                })}
              </span>
            </span>
            <Button
              type="button"
              variant="link"
              size="sm"
              disabled={saving || attempted}
              data-bulk-again=""
              onClick={() => {
                setView("text");
                window.requestAnimationFrame(() => field.current?.focus());
              }}
            >
              {t("import.bulk.pasteAgain")}
            </Button>
          </div>
          {split.levels.length > 1 && !attempted ? (
            <div className="flex flex-wrap items-center gap-2 text-sm text-secondary-foreground">
              <span id={`${id}-level`}>{t("import.bulk.levelLabel")}</span>
              <ToggleGroup
                label={t("import.bulk.levelLabel")}
                value={String(split.level ?? split.levels[0])}
                onValueChange={(next) => {
                  setStatuses({});
                  setLevel(Number(next));
                }}
              >
                {split.levels.map((each) => (
                  <ToggleGroupItem key={each} value={String(each)}>
                    {"#".repeat(each)}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </div>
          ) : null}
          <h4
            className="m-0 text-xs font-semibold tracking-wide text-muted-foreground uppercase"
            data-bulk-kicker=""
          >
            {kicker}
          </h4>
          <ul
            aria-label={t(byUnit("import.bulk.listName", unit))}
            className="m-0 grid list-none grid-cols-[1rem_2rem_minmax(0,1fr)_auto] gap-x-3 border-t border-border p-0"
          >
            {split.lead ? (
              <li className="col-span-full grid grid-cols-subgrid">
                <div
                  className="col-span-full grid min-h-10 grid-cols-subgrid items-center border-b border-border px-2 py-2"
                  data-bulk-lead={joinLead ? "joined" : "out"}
                >
                  <Ban aria-hidden="true" className="size-3.5 text-muted-foreground" />
                  <span />
                  <span className="min-w-0 font-reading text-reading leading-snug text-secondary-foreground">
                    {t("import.bulk.lead")}
                    <span className="block font-sans text-xs text-muted-foreground">
                      {t(split.lead.words === 1 ? "import.bulk.wordsOne" : "import.bulk.words", {
                        values: { count: new Intl.NumberFormat(t.locale).format(split.lead.words) }
                      })}
                      {joinLead && rows[0]
                        ? ` · ${t(byUnit("import.bulk.leadJoined", unit), { values: { number: rows[0].number ?? rows[0].title } })}`
                        : ""}
                    </span>
                  </span>
                  {rows[0] && !attempted ? (
                    <Button
                      type="button"
                      variant="link"
                      size="sm"
                      data-bulk-join=""
                      aria-pressed={joinLead}
                      onClick={() => {
                        setStatuses({});
                        setJoinLead(!joinLead);
                      }}
                    >
                      {joinLead
                        ? t("import.bulk.leadSeparate")
                        : t(byUnit("import.bulk.leadJoin", unit), {
                            values: { number: rows[0].number ?? rows[0].title }
                          })}
                    </Button>
                  ) : (
                    <span className="text-xs whitespace-nowrap text-secondary-foreground">
                      {t(joinLead ? "import.bulk.leadIn" : "import.bulk.leadOut")}
                    </span>
                  )}
                </div>
              </li>
            ) : null}
            {rows.map((row) => (
              <li key={row.key} className="col-span-full grid grid-cols-subgrid">
                <RowView
                  t={t}
                  unit={unit}
                  row={row}
                  status={shown[row.key]}
                  attempted={attempted}
                />
              </li>
            ))}
          </ul>
          {split.lead && !joinLead && rows[0] && !attempted ? (
            <p className="m-0 text-sm text-secondary-foreground [text-wrap:pretty]">
              {t(byUnit("import.bulk.leadHint", unit), {
                values: { number: rows[0].number ?? rows[0].title }
              })}
            </p>
          ) : null}
        </div>
      )}
      <div className="sticky bottom-0 mt-4 grid gap-2 border-t border-border bg-background pt-3 pb-1">
        <p
          role="status"
          aria-live="polite"
          data-bulk-status=""
          className={cn(
            "m-0 flex min-h-5 items-start gap-2 text-sm",
            status ? "text-foreground" : "text-secondary-foreground"
          )}
        >
          {status ? (
            <>
              <AlertTriangle aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />
              <span className="min-w-0 [text-wrap:pretty]">{status}</span>
            </>
          ) : (
            <span className="[text-wrap:pretty]">
              {t(
                options.mode === "storeOnly"
                  ? byUnit("import.bulk.eachStoreOnly", unit)
                  : byUnit("import.bulk.each", unit)
              )}
            </span>
          )}
        </p>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <ModeChip
            t={t}
            mode={options.mode}
            modeName={modeName}
            readiness={readiness}
            onMode={chooseMode}
            disabled={saving}
          />
          <span className="flex gap-2">
            <Button
              type="button"
              variant="secondary"
              disabled={saving}
              data-bulk-cancel=""
              onClick={close}
            >
              {t(attempted ? "import.bulk.close" : "import.bulk.cancel")}
              <Kbd aria-hidden="true">Esc</Kbd>
            </Button>
            <Button
              type="button"
              variant="primary"
              data-bulk-save=""
              aria-keyshortcuts="Meta+Enter"
              unavailable={!canSave && !saving}
              busy={saving}
              onClick={() => void save()}
            >
              {attempted
                ? t("import.bulk.retry")
                : t(
                    tally.toCreate.length === 1
                      ? byUnit("import.bulk.createOne", unit)
                      : byUnit("import.bulk.create", unit),
                    { values: { count: tally.toCreate.length } }
                  )}
              <Kbd aria-hidden="true" tone={canSave || saving ? "on-solid" : "default"}>
                ⌘↵
              </Kbd>
            </Button>
          </span>
        </div>
      </div>
      {view === "text" && !text.trim() ? (
        <p className="m-0 mt-2 flex items-center gap-1.5 text-sm text-secondary-foreground">
          <ChevronRight aria-hidden="true" className="size-4 shrink-0" />
          {t(byUnit("import.bulk.next", unit))}
        </p>
      ) : null}
    </section>
  );
}

function RowView({
  t,
  unit,
  row,
  status,
  attempted
}: {
  t: Translator;
  unit: PartUnit;
  row: BulkRow;
  status: RowStatus | undefined;
  attempted: boolean;
}) {
  const words = t(row.words === 1 ? "import.bulk.wordsOne" : "import.bulk.words", {
    values: { count: new Intl.NumberFormat(t.locale).format(row.words) }
  });
  const pages = row.pages
    ? t("sourcePage.parts.pages", { values: { pages: row.pages.start } })
    : null;
  const state = row.existing ? (
    <span className="text-secondary-foreground">{t(byUnit("import.bulk.existing", unit))}</span>
  ) : status?.kind === "saved" ? (
    <span className="inline-flex items-center gap-1 text-secondary-foreground">
      <Check aria-hidden="true" className="size-3.5 text-success" />
      {t(status.existing ? "import.bulk.savedBefore" : "import.bulk.saved")}
    </span>
  ) : status?.kind === "saving" ? (
    <span className="inline-flex items-center gap-1 text-secondary-foreground">
      <LoaderCircle aria-hidden="true" className="size-3.5 motion-safe:animate-spin" />
      {t("import.bulk.saving")}
    </span>
  ) : status?.kind === "failed" ? (
    <span className="inline-flex items-center gap-1 text-foreground">
      <AlertTriangle aria-hidden="true" className="size-3.5 text-warning" />
      {t("import.bulk.notSaved")}
    </span>
  ) : attempted ? (
    <span className="text-secondary-foreground">{t("import.bulk.waiting")}</span>
  ) : (
    <span className="text-secondary-foreground tabular-nums">
      {[words, pages].filter(Boolean).join(" · ")}
    </span>
  );
  return (
    <div
      className="col-span-full grid min-h-12 grid-cols-subgrid items-center border-b border-border px-2 py-2"
      data-bulk-row={row.index}
      data-state={row.existing ? "existing" : (status?.kind ?? "new")}
    >
      <FileText aria-hidden="true" className="size-3.5 text-muted-foreground" />
      <span className="text-right text-sm whitespace-nowrap text-muted-foreground tabular-nums">
        {row.number ?? ""}
      </span>
      <span className="grid min-w-0 gap-0.5">
        <span className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span
            className={cn(
              "min-w-0 font-reading text-reading leading-snug [overflow-wrap:anywhere]",
              row.existing ? "text-secondary-foreground" : "text-foreground"
            )}
          >
            {row.title}
          </span>
          {row.fromPlan ? (
            <span className="rounded-full border border-border px-2 text-xs leading-5 text-secondary-foreground">
              {t("import.bulk.fromPlan")}
            </span>
          ) : null}
        </span>
        {row.opening ? (
          <span className="min-w-0 text-sm text-secondary-foreground [overflow-wrap:anywhere]">
            {row.opening}
          </span>
        ) : null}
      </span>
      <span className="text-xs whitespace-nowrap">{state}</span>
    </div>
  );
}
