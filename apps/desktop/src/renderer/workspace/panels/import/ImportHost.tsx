import { useCallback, useEffect, useState } from "react";
import { formatObjectAddress, type SourceItemType } from "@app/domain";
import type { Translator } from "@app/i18n";

import type { SourceDetail } from "../../../../shared/ipc";
import { Button } from "../../../components/ui/button";
import { EmptyState } from "../../../components/ui/empty-state";
import { LoadingState } from "../../../components/ui/skeleton";
import type { PanelLoadState } from "../../PanelFrame";
import { parseViewAddress } from "../../route";
import { ImportPanelNext } from "./ImportPanelNext";
import { ImportErrorPage, ImportSkeleton } from "./page-parts";
import { PartComposerHost } from "./PartComposerHost";
import { SourceEditForm, type EditBlock } from "./SourceEditForm";

/** The source an import address edits (`memora://import?source=<id>`), or null for a new import. */
export function editedSourceId(address: string): string | null {
  const view = parseViewAddress(address);
  return view?.view === "import" && view.sourceId ? view.sourceId : null;
}

/** The kind a new import's address opens the composer on (`memora://import?kind=<kind>`, D46). */
export function composerKindOf(address: string): SourceItemType | null {
  const view = parseViewAddress(address);
  return view?.view === "import" && view.kind ? view.kind : null;
}

type Data =
  | { status: "loading" }
  | { status: "error" }
  | { status: "gone" }
  | { status: "ready"; metadataEnrichmentEnabled: boolean; source: SourceDetail | null };

/** What the rebuilt panels need to start; read once per address and again on "Tentar de novo". */
export function useImportStart(sourceId: string | null, active: boolean) {
  const [attempt, setAttempt] = useState(0);
  const key = `${sourceId ?? ""}:${attempt}`;
  const [answer, setAnswer] = useState<{ key: string; data: Data } | null>(null);
  useEffect(() => {
    if (!active) return undefined;
    let live = true;
    void (async () => {
      let data: Data;
      try {
        // A new import reads only whether the lookup is on; if that read fails the import still
        // opens with the lookup off. An edit needs both, and says so when it cannot read them.
        const [app, source] = await Promise.all([
          sourceId ? window.app.settings.getApp() : window.app.settings.getApp().catch(() => null),
          sourceId ? window.app.knowledge.getSourceDetail(sourceId) : Promise.resolve(null)
        ]);
        data =
          sourceId && source === null
            ? { status: "gone" }
            : {
                status: "ready",
                metadataEnrichmentEnabled: app?.metadataEnrichmentEnabled ?? false,
                source
              };
      } catch {
        data = { status: "error" };
      }
      if (live) setAnswer({ key, data });
    })();
    return () => {
      live = false;
    };
  }, [sourceId, active, key]);
  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  const data: Data = answer?.key === key ? answer.data : { status: "loading" };
  return { data, retry };
}

export const loadStateOf = (data: Data): PanelLoadState =>
  data.status === "ready"
    ? "success"
    : data.status === "gone"
      ? "empty"
      : data.status === "error"
        ? "error"
        : "loading";

/** The container a part composer's address writes into (`memora://import?parent=<id>`, D47). */
export function partParentId(address: string): string | null {
  const view = parseViewAddress(address);
  return view?.view === "import" && view.parentId ? view.parentId : null;
}

/** The plan row a part composer's address opens on (`&slot=<index>`, T240), or null. */
export function partPlanSlot(address: string): number | null {
  const view = parseViewAddress(address);
  return view?.view === "import" && view.parentId && view.slot !== undefined ? view.slot : null;
}

type ImportHostProps = Parameters<typeof NewImportHost>[0];

/**
 * The rebuilt import in a panel (D20): the new import at `memora://import`, "Editar fonte" at
 * `memora://import?source=<id>`, a new part of a container at `memora://import?parent=<id>` (D47),
 * with the panel's loading, error and gone states. T208 mounts it in `import.panel.tsx` inside the
 * leave guard it keeps; this host reports dirtiness through `onDirtyChange` and, after a save,
 * replaces itself with the saved Source (a part's, with its container).
 */
export function ImportHost(props: ImportHostProps) {
  const parentId = partParentId(props.address);
  if (!parentId) return <NewImportHost {...props} />;
  return (
    <PartComposerHost
      t={props.t}
      parentId={parentId}
      planSlot={partPlanSlot(props.address)}
      active={props.active}
      onState={props.onState}
      onOpen={props.onOpen}
      {...(props.portal === undefined ? {} : { portal: props.portal })}
      {...(props.onDirtyChange ? { onDirtyChange: props.onDirtyChange } : {})}
      {...(props.onCancel ? { onCancel: props.onCancel } : {})}
    />
  );
}

function NewImportHost({
  t,
  address,
  active,
  onState,
  onOpen,
  onDirtyChange,
  onCancel,
  initialKind,
  portal = true,
  editBlock,
  editChanges,
  autoChooseFile
}: {
  t: Translator;
  address: string;
  active: boolean;
  onState: (state: PanelLoadState) => void;
  onOpen: (address: string, options?: { replace?: boolean }) => void;
  onDirtyChange?: (dirty: boolean) => void;
  onCancel?: () => void;
  initialKind?: SourceItemType;
  portal?: boolean;
  /** Screens only: the edit form as a save left it (the conflict, the processing lock). */
  editBlock?: EditBlock;
  editChanges?: Record<string, string>;
  /** Screens only: the new import starts by choosing a file. */
  autoChooseFile?: boolean;
}) {
  const sourceId = editedSourceId(address);
  const kind = initialKind ?? composerKindOf(address);
  const { data, retry } = useImportStart(sourceId, active);
  const [readState, setReadState] = useState<"ready" | "empty" | "error">("ready");
  const loaded = loadStateOf(data);
  const reported = loaded === "success" && readState !== "ready" ? readState : loaded;
  useEffect(() => onState(reported), [onState, reported]);
  const land = useCallback(
    (id: string) => {
      onDirtyChange?.(false);
      onOpen(formatObjectAddress({ kind: "source", id }), { replace: true });
    },
    [onDirtyChange, onOpen]
  );
  const openSettings = useCallback(() => onOpen("memora://settings/integrations"), [onOpen]);
  const openAiSettings = useCallback(() => onOpen("memora://settings/ai"), [onOpen]);
  // A recent import's row opens its source; the start page has nothing to keep.
  const openSource = useCallback(
    (id: string) => onOpen(formatObjectAddress({ kind: "source", id })),
    [onOpen]
  );

  if (data.status === "loading")
    return (
      <LoadingState t={t}>
        <ImportSkeleton variant={sourceId ? "edit" : kind ? "compose" : "start"} />
      </LoadingState>
    );
  if (data.status === "error")
    return (
      <ImportErrorPage
        t={t}
        surface={sourceId ? "import-edit" : "import"}
        place={t(sourceId ? "addFlow.importPanel.editTitle" : "import.flow.panelTitle")}
        title={t(sourceId ? "import.edit.openFailedTitle" : "import.flow.openFailedTitle")}
        reason={t(sourceId ? "addFlow.importPanel.errors.open" : "import.flow.openFailed")}
        onRetry={retry}
        {...(onCancel ? { onClose: onCancel } : {})}
      />
    );
  if (data.status === "gone")
    return (
      <EmptyState
        className="max-w-(--measure)"
        headline={t("addFlow.importPanel.gone.title")}
        action={
          <Button variant="secondary" onClick={() => onOpen("memora://library")}>
            {t("addFlow.importPanel.gone.action")}
          </Button>
        }
      >
        {t("addFlow.importPanel.gone.body")}
      </EmptyState>
    );
  if (data.source)
    return (
      <SourceEditForm
        t={t}
        source={data.source}
        onSaved={land}
        portal={portal}
        {...(onCancel ? { onCancel } : {})}
        {...(onDirtyChange ? { onDirtyChange } : {})}
        {...(editBlock ? { initialBlock: editBlock } : {})}
        {...(editChanges ? { initialChanges: editChanges } : {})}
      />
    );
  return (
    <ImportPanelNext
      t={t}
      active={active}
      metadataEnrichmentEnabled={data.metadataEnrichmentEnabled}
      onSaved={land}
      onOpenSettings={openSettings}
      onOpenAiSettings={openAiSettings}
      onOpenSource={openSource}
      portal={portal}
      onReadState={setReadState}
      autoChooseFile={autoChooseFile ?? false}
      {...(kind ? { initialKind: kind } : {})}
      {...(onCancel ? { onCancel } : {})}
      {...(onDirtyChange ? { onDirtyChange } : {})}
    />
  );
}
