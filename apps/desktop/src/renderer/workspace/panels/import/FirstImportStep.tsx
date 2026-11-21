import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Link2, PencilLine } from "lucide-react";
import type { MessageKey, Translator } from "@app/i18n";

import type { FileImportProgress } from "../../../../shared/ipc";
import { watchImportProgress } from "../../../lib/bus-followers";
import { useWriterRouteReady } from "../../../lib/writer-route";
import { Button } from "../../../components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "../../../components/ui/toggle-group";
import { descriptorFromFile } from "../../add/add-descriptor";
import { importModes, modeCopy, type ImportMode } from "../../add/add-model";
import { useImportOptions } from "./import-options";
import { readErrorKeys, readErrorOf, type ReadError } from "./import-model";
import { DropZone } from "./ImportStart";
import { SectionLabel } from "./page-parts";
import { savedStatus } from "./ImportPanelNext";
import { cn } from "../../../lib/cn";
import type { DroppedRefusal } from "../../../../shared/ipc-drop";
import { useWindowDrop } from "../../add/use-window-drop";

const thread: readonly MessageKey[] = [
  "import.firstStep.thread.read",
  "import.firstStep.thread.notes",
  "import.firstStep.thread.place",
  "import.firstStep.thread.gardener"
];

/** A dropped file's refusal as the error `readErrorOf` tells apart (frame 2d's reasons). */
const refusalErrors: Readonly<Record<DroppedRefusal, string>> = {
  notAFile: "errors.common.unknown",
  symlink: "errors.common.unknown",
  empty: "errors.ingestion.noText",
  tooLarge: "errors.common.fileTooLarge",
  unsupported: "errors.common.unsupportedFile",
  unreadable: "errors.common.unknown"
};

const agreed: readonly MessageKey[] = [
  "import.firstStep.agreed.local",
  "import.firstStep.agreed.undo",
  "import.firstStep.agreed.nothingToSet"
];

/**
 * Why the mode is the one shown, in the help under "Como importar". While the writer's readiness
 * loads nothing is claimed; "Escolha sua" only follows a choice the person made.
 */
function modeReason(mode: ImportMode, writerReady: boolean | null, chosen: boolean): MessageKey {
  if (writerReady === null && !chosen) return "import.firstStep.reasonLoading";
  if (chosen) return "import.firstStep.reasonOther";
  if (mode === "secondBrain") return "import.firstStep.reasonSecondBrain";
  if (writerReady === false && mode === "searchable") return "import.firstStep.reasonNoWriter";
  return "import.firstStep.reasonOther";
}

/**
 * The first run's step 3 (F5 `#empty`, design record §7.7; D20, FU-06): the first source in two
 * gestures, "Escolher arquivo" then the picker's "Abrir"; the import starts on the choice with the
 * mode chosen here, and the app lands on the source. Colar link and Escrever uma nota sit in the
 * zone when their host wires them (T236). The step's title is the first run's own heading; this
 * surface draws no heading of its own (gate U2, eighth reading).
 */
export function FirstImportStep({
  t,
  active = true,
  onSaved,
  onLink,
  onNote,
  autoChooseFile = false,
  initialProgress = null,
  ownFrame = true,
  onReadState
}: {
  t: Translator;
  active?: boolean;
  onSaved: (sourceItemId: string, status?: MessageKey) => void;
  onLink?: () => void;
  onNote?: () => void;
  /** Screens only: start by choosing a file. */
  autoChooseFile?: boolean;
  /** Screens only: the import is under way, at this progress. */
  initialProgress?: FileImportProgress | null;
  /**
   * Whether the step is its own surface (`first-import-step`, what J1 reads). The onboarding
   * screen, which is the surface there, passes false so the step's frame does not stand in for it.
   */
  ownFrame?: boolean;
  onReadState?: (state: "ready" | "empty" | "error") => void;
}) {
  const writerReady = useWriterRouteReady(active);
  const { options, chooseMode, settledPlan } = useImportOptions(writerReady);
  const unsettled = writerReady === null && !options.modeChosen;
  const readiness =
    writerReady === null
      ? ({ status: "loading" } as const)
      : ({ status: "ready", writer: writerReady } as const);
  const [progress, setProgress] = useState<FileImportProgress | null>(initialProgress);
  const [failure, setFailure] = useState<ReadError | null>(null);
  const runId = useRef<string | null>(null);
  /** One import at a time, whichever door it came through (the button or a drop). */
  const working = useRef(false);

  useEffect(
    () =>
      watchImportProgress(
        () => window.app,
        active,
        () => runId.current,
        (event) =>
          setProgress((current) =>
            current
              ? {
                  ...current,
                  stage: event.stage ?? current.stage,
                  progress: event.fraction,
                  ...(event.completedPages === undefined
                    ? {}
                    : { completedPages: event.completedPages }),
                  ...(event.totalPages === undefined ? {} : { totalPages: event.totalPages })
                }
              : current
          )
      ),
    [active]
  );

  useEffect(() => {
    onReadState?.(failure === null ? "ready" : failure === "noText" ? "empty" : "error");
  }, [failure, onReadState]);

  async function chooseFile() {
    if (working.current) return;
    working.current = true;
    const requestId = window.crypto.randomUUID();
    runId.current = requestId;
    setFailure(null);
    setProgress({ requestId, stage: "selecting_file", progress: 0.01 });
    try {
      const file = await window.app.ingestion.extractFileMetadata({
        sourceType: "GenericDocument",
        requestId
      });
      if (!file) {
        setProgress(null);
        return;
      }
      const result = await window.app.ingestion.importFile({
        fileToken: file.fileToken,
        descriptor: descriptorFromFile(file),
        duplicatePolicy: "ignore",
        processingPlan: await settledPlan()
      });
      if (result) onSaved(result.sourceItemId, savedStatus(result));
      else setProgress(null);
    } catch (error) {
      setProgress(null);
      setFailure(readErrorOf(error));
    } finally {
      runId.current = null;
      working.current = false;
    }
  }

  /**
   * Files dropped on the window (the workspace is not mounted during the first run, so its drop
   * overlay is not listening): the first file takes the button's path, with the mode shown. The app
   * lands on it; the others then follow it into the Library one at a time, as Add's drop does (a
   * failure among them has no screen to show on once the first run has gone).
   */
  async function importDropped(files: File[]) {
    if (working.current || files.length === 0) return;
    working.current = true;
    setFailure(null);
    setProgress({
      requestId: window.crypto.randomUUID(),
      stage: "selecting_file",
      progress: 0.01
    });
    try {
      const [first, ...rest] = files;
      const plan = await settledPlan();
      const importOne = async (file: File) => {
        const [prepared] = await window.app.ingestion.prepareDroppedFiles([file]);
        if (!prepared) throw new Error("errors.common.unknown");
        if (prepared.status === "refused") throw new Error(refusalErrors[prepared.reason]);
        return window.app.ingestion.importFile({
          fileToken: prepared.fileToken,
          descriptor: descriptorFromFile({
            fileName: prepared.name,
            mimeType: prepared.mimeType,
            draft: prepared.draft
          }),
          duplicatePolicy: "ignore",
          processingPlan: plan
        });
      };
      const result = await importOne(first!);
      if (!result) {
        setProgress(null);
        return;
      }
      onSaved(result.sourceItemId, savedStatus(result));
      for (const file of rest) await importOne(file).catch(() => null);
    } catch (error) {
      setProgress(null);
      setFailure(readErrorOf(error));
    } finally {
      working.current = false;
    }
  }
  useWindowDrop((files) => void importDropped(files), active);

  useEffect(() => {
    if (autoChooseFile) queueMicrotask(() => void chooseFile());
    // Once, where the screen starts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const percent = Math.round((progress?.progress ?? 0) * 100);
  return (
    <div
      className="grid gap-7"
      aria-busy={writerReady === null || undefined}
      {...(ownFrame
        ? {
            "data-surface": "first-import-step",
            "data-state":
              failure !== null
                ? failure === "noText"
                  ? "empty"
                  : "error"
                : writerReady === null
                  ? "loading"
                  : "success"
          }
        : {})}
    >
      <p className="m-0 max-w-[37.5rem] text-base leading-7 text-secondary-foreground">
        {t("import.firstStep.lead")}
      </p>
      <div className="grid gap-3">
        <DropZone
          t={t}
          busy={progress !== null}
          headline={t("import.firstStep.dropHere")}
          onChooseFile={() => void chooseFile()}
          after={t("import.firstStep.later")}
        />
        {onLink || onNote ? (
          <div className="flex flex-wrap gap-2">
            {onLink ? (
              <Button variant="secondary" onClick={onLink}>
                <Link2 aria-hidden="true" />
                {t("import.flow.originLink")}
              </Button>
            ) : null}
            {onNote ? (
              <Button variant="secondary" onClick={onNote}>
                <PencilLine aria-hidden="true" />
                {t("import.flow.originNote")}
              </Button>
            ) : null}
          </div>
        ) : null}
        {progress ? (
          <div role="status" className="grid gap-1.5">
            <p className="m-0 flex justify-between gap-3 text-sm text-foreground">
              <span>{t("import.firstStep.reading")}</span>
              <span className="tabular-nums text-secondary-foreground">
                {t("import.progress.percent", { values: { percent } })}
              </span>
            </p>
            <div className="h-1.5 overflow-hidden rounded-full bg-soft" aria-hidden="true">
              <div
                className="h-full rounded-full bg-accent"
                style={{ width: `${Math.max(2, percent)}%` }}
              />
            </div>
          </div>
        ) : failure ? (
          <p
            role={failure === "noText" ? "status" : "alert"}
            className={cn(
              "m-0 flex items-start gap-2.5 rounded-lg border border-border border-l-2 border-l-danger",
              "bg-surface px-4 py-3 text-sm text-foreground [&>svg]:mt-0.5 [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-danger"
            )}
          >
            <AlertTriangle aria-hidden="true" />
            <span>
              <strong className="font-semibold">{t("import.readError.lead")}</strong>{" "}
              <span className="[text-wrap:pretty]">
                {t(readErrorKeys[failure])} {t("import.firstStep.tryAgain")}
              </span>
            </span>
          </p>
        ) : null}
      </div>

      <section aria-labelledby="first-mode" className="grid gap-2.5">
        <SectionLabel id="first-mode">{t("import.firstStep.howTitle")}</SectionLabel>
        <ToggleGroup<ImportMode | "">
          label={t("import.firstStep.howTitle")}
          // No segment is pressed while the readiness loads: the mode is not known yet.
          value={unsettled ? "" : options.mode}
          aria-busy={unsettled || undefined}
          // The import under way has its plan: a mode chosen now would change nothing.
          disabled={progress !== null}
          onValueChange={(mode) => {
            if (mode !== "") chooseMode(mode);
          }}
          className="flex-wrap"
        >
          {importModes.map((mode) => (
            <ToggleGroupItem
              key={mode}
              value={mode}
              // While the file is read the group rests, but the mode the import uses stays marked:
              // the shared segment draws its pressed look only when enabled.
              className={cn(
                "disabled:data-[state=on]:bg-surface disabled:data-[state=on]:font-semibold",
                "disabled:data-[state=on]:text-foreground disabled:data-[state=on]:opacity-100",
                "disabled:data-[state=on]:[box-shadow:0_0_0_1px_var(--border-strong)]"
              )}
            >
              {t(modeCopy(mode, readiness).name)}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <p
          aria-live="polite"
          className="m-0 max-w-[37.5rem] text-sm leading-6 text-secondary-foreground"
        >
          {t(modeReason(options.mode, writerReady, options.modeChosen))}
        </p>
        <p className="m-0 max-w-[37.5rem] text-sm leading-6 text-secondary-foreground">
          {t("import.firstStep.landing")}
        </p>
      </section>

      <div className="grid gap-8 @min-[40rem]:grid-cols-2">
        <section aria-labelledby="first-thread" className="grid content-start gap-3">
          <SectionLabel id="first-thread">{t("import.firstStep.threadTitle")}</SectionLabel>
          <ol className="m-0 grid list-none gap-0 p-0">
            {thread.map((key, index) => (
              <li key={key} className="relative flex gap-3 pb-4 last:pb-0">
                {index < thread.length - 1 ? (
                  <span
                    aria-hidden="true"
                    className="absolute left-[0.3125rem] top-4 h-[calc(100%-0.75rem)] w-px bg-border-strong"
                  />
                ) : null}
                <span
                  aria-hidden="true"
                  className="mt-1.5 size-2.5 shrink-0 rounded-full border border-border-strong bg-background"
                />
                <span className="text-sm leading-6 text-foreground">{t(key)}</span>
              </li>
            ))}
          </ol>
        </section>
        <section aria-labelledby="first-agreed" className="grid content-start gap-3">
          <SectionLabel id="first-agreed">{t("import.firstStep.agreedTitle")}</SectionLabel>
          <ul className="m-0 grid list-none gap-2 p-0">
            {agreed.map((key) => (
              <li key={key} className="text-sm leading-6 text-foreground">
                {t(key)}
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}
