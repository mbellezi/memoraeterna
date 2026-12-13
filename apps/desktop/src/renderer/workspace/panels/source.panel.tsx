import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode
} from "react";
import { parseObjectAddress, type ObjectSummary } from "@app/domain";
import type { Translator } from "@app/i18n";

import type { SourceDetail } from "../../../shared/ipc";
import { NoteLeaveDialog } from "../../components/note-page/NoteLeaveDialog";
import { EmptyState } from "../../components/ui/empty-state";
import { ErrorState } from "../../components/ui/error-state";
import { Button } from "../../components/ui/button";
import { LoadingState, Skeleton, SkeletonLines } from "../../components/ui/skeleton";
import { recordView } from "../../lib/view-history";
import { readWriterRoute } from "../../lib/writer-route";
import type { PanelLoadState } from "../PanelFrame";
import type { PanelProps } from "../PanelStack";
import { useCitationOrigin } from "./source/citation-origin";
import { SourceController, type SourceSnapshot } from "./source/source-controller";
import { SourceDeletion } from "./source/source-delete";
import { SourceDeleteDialog } from "./source/source-delete-dialog";
import { deletePlan } from "./source/source-panel-model";
import { clearEdit } from "./source/edit/edit-intent";
import { sourceLeaveCopy } from "./source/edit/leave-copy";
import { SourceGrid, SourcePanelView } from "./source/SourcePanelView";
import { dropPastes, unsavedPaste, type PasteStore } from "./source/parts/paste-sessions";
import { SourceStripSkeleton } from "./source/SourceStrip";
import { stripModel } from "./source/source-strip-model";

/**
 * The Source panel (design record 6.2, T140): one source with its live generation strip, its notes
 * and where each one sits in the tree, its connections, its text with the cited passage marked, and
 * its details. `panels/*.panel.tsx` registers by file: this module exports the four parts the stack
 * needs. The page reads through `SourceController` (the source, the strip's values, the notes'
 * places) and follows the bus; it holds no timer and asks nothing while hidden.
 */

export const kind = "source";

/** Any address of a source, with or without an anchor (`#passage`, `#span`, `#relation`). */
export function match(address: string): boolean {
  return parseObjectAddress(address)?.kind === "source";
}

export function title(summary: ObjectSummary | null): string {
  return summary?.title ?? "";
}

const sourceIdOf = (address: string): string | null => {
  const parsed = parseObjectAddress(address);
  return parsed?.kind === "source" ? parsed.id : null;
};

/** The state the frame writes for a snapshot of the controller. */
export function loadStateOf(snapshot: SourceSnapshot): PanelLoadState {
  switch (snapshot.load.status) {
    case "loading":
      return "loading";
    case "error":
      return "error";
    case "missing":
      return "empty";
    case "ready":
      return "success";
  }
}

function PanelLoading({ t, compact }: { t: Translator; compact: boolean }) {
  return (
    <SourceGrid>
      <LoadingState t={t} className="max-w-(--measure)">
        <Skeleton className="h-6 w-4/5 max-w-(--measure) sm:w-3/5" />
        <Skeleton className="w-2/5" />
        {compact ? null : <SourceStripSkeleton />}
        <SkeletonLines lines={compact ? 3 : 4} className="mt-2 max-w-(--measure)" />
      </LoadingState>
    </SourceGrid>
  );
}

export function Component({
  t,
  address,
  mode,
  active,
  onState,
  onPlace,
  onOpen,
  onClose,
  onBack,
  opener,
  current,
  onLeaveGuard
}: PanelProps) {
  const sourceId = sourceIdOf(address);
  // T242 L2: a paste the parts tab keeps (the planner's, the bulk's) asks before the page goes.
  const [leaving, setLeaving] = useState<{ go: () => void; store: PasteStore } | null>(null);
  useEffect(() => {
    if (!onLeaveGuard || !sourceId) return undefined;
    onLeaveGuard((go) => {
      const store = unsavedPaste(sourceId);
      if (store) setLeaving({ go, store });
      else go();
    });
    return () => onLeaveGuard(null);
  }, [onLeaveGuard, sourceId]);
  const [controller] = useState(
    () =>
      new SourceController({
        api: () => window.app,
        record: recordView,
        // The route "Atualizar notas" would use, read as the import reads it (M3).
        writerRoute: () =>
          readWriterRoute({
            listProfiles: () => window.app.ai.listProfiles(),
            listProfileTasks: () => window.app.ai.listProfileTasks(),
            listTaskRoutes: () => window.app.ai.listTaskRoutes(),
            listProviders: () => window.app.ai.listProviders(),
            listLocalModelStatuses: () => window.app.localModels.statuses()
          })
      })
  );
  const snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  // A passage landed on from a Question's citation says so, with the way back (design record 6.4).
  const origin = useCitationOrigin(address, opener, active);
  // The confirmation to delete the source lives here, not in the page: once the source is gone the
  // page gives way to "this source is no longer in your library", and the dialog must outlast it.
  const [deletion] = useState(
    () => new SourceDeletion({ api: () => window.app, onDeleted: () => undefined })
  );
  useEffect(() => deletion.bind(() => onClose?.()), [deletion, onClose]);
  const deleteState = useSyncExternalStore(deletion.subscribe, deletion.getSnapshot);
  const menuRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (sourceId) controller.show(sourceId, active);
  }, [controller, sourceId, active]);
  useEffect(() => () => controller.dispose(), [controller]);

  const reported: PanelLoadState = sourceId ? loadStateOf(snapshot) : "error";
  useEffect(() => onState(reported), [onState, reported]);
  // A source that is gone spends an edit intent waiting for it (m5): no later page opens on it.
  const gone = snapshot.load.status === "missing";
  useEffect(() => {
    if (gone && sourceId) clearEdit(sourceId);
  }, [gone, sourceId]);

  // While the source is being made its place is a guess the ribbon says so; afterwards it is placed.
  const strip = snapshot.strip.status === "ready" ? snapshot.strip.progress : null;
  const unfinished = useMemo(() => {
    const kindOfStrip = stripModel(strip, snapshot.readAt).kind;
    return kindOfStrip === "running" || kindOfStrip === "paused" || kindOfStrip === "needsYou";
  }, [strip, snapshot.readAt]);
  useEffect(
    () => onPlace({ place: unfinished ? "tentativeSource" : "placed" }),
    [onPlace, unfinished]
  );

  const detail = snapshot.load.status === "ready" ? snapshot.load.detail : null;
  const generating = useMemo(
    () => stripModel(strip, snapshot.readAt).kind === "running",
    [strip, snapshot.readAt]
  );
  const want = useCallback((ids: readonly string[]) => controller.want(ids), [controller]);
  const handlers = useMemo(
    () => ({
      onOpen,
      onRetryStrip: () => controller.retryStrip(),
      onRun: (request: "notes" | "retry", options?: { parts?: boolean }) =>
        void controller.run(request, options),
      onRefreshSummary: () => void controller.refreshSummary(),
      onFresh: (fresh: SourceDetail) => controller.accept(fresh),
      onUpdateNotes: () => void controller.updateNotes(),
      onProbeRuns: () => controller.probeRuns(),
      onWatchRuns: (on: boolean) => controller.watchRuns(on),
      onReadNotesRoute: () => void controller.readNotesRoute(),
      onRetryNotesRoute: () => void controller.readNotesRoute(true),
      want,
      onDelete: () => {
        if (sourceId && detail) deletion.open(sourceId, deletePlan(detail, generating));
      },
      ...(onBack ? { onBack } : {})
    }),
    [controller, deletion, detail, generating, onOpen, onBack, sourceId, want]
  );

  // The leave guard (D47, frame 8e): a close, a Back, a fold or another address in this panel asks
  // before it drops an edit that was not saved; "Descartar e sair" closes the edit and goes on.
  const guard = useLeaveGuard(onLeaveGuard);

  const withDialog = (page: ReactNode) => (
    <>
      {page}
      {guard.leaving ? (
        <NoteLeaveDialog
          t={t}
          copy={sourceLeaveCopy}
          onKeepEditing={guard.keep}
          onDiscard={guard.discard}
        />
      ) : null}
      <SourceDeleteDialog
        t={t}
        snapshot={deleteState}
        onCancel={() => deletion.cancel()}
        onConfirm={() => void deletion.proceed()}
        onAcknowledge={() => deletion.acknowledge()}
        returnFocus={() => menuRef.current?.focus()}
      />
      {leaving ? (
        <NoteLeaveDialog
          t={t}
          copy={leaving.store.copy}
          onKeepEditing={() => setLeaving(null)}
          onDiscard={() => {
            const go = leaving.go;
            if (sourceId) dropPastes(sourceId);
            setLeaving(null);
            go();
          }}
        />
      ) : null}
    </>
  );

  if (reported === "loading")
    return withDialog(<PanelLoading t={t} compact={mode === "compact"} />);
  if (reported === "error")
    return withDialog(
      <SourceGrid>
        <ErrorState
          t={t}
          className="max-w-(--measure)"
          message={t("sourcePage.errors.open")}
          kept={t("sourcePage.errors.kept")}
          retryLabel={t("shell.actions.retry")}
          onRetry={() => controller.retry()}
        />
      </SourceGrid>
    );
  if (snapshot.load.status !== "ready")
    return withDialog(
      <SourceGrid>
        <EmptyState
          className="max-w-(--measure)"
          headline={t("sourcePage.gone.title")}
          action={
            <Button variant="secondary" onClick={() => onOpen("memora://library")}>
              {t("sourcePage.gone.action")}
            </Button>
          }
        >
          {t("sourcePage.gone.body")}
        </EmptyState>
      </SourceGrid>
    );
  return withDialog(
    <SourcePanelView
      t={t}
      address={address}
      mode={mode}
      current={current}
      detail={snapshot.load.detail}
      snapshot={snapshot}
      handlers={handlers}
      deleting={deleteState.phase === "deleting"}
      menuRef={menuRef}
      origin={origin}
      active={active}
      onDirtyChange={guard.setDirty}
      dropToken={guard.dropped}
    />
  );
}

/**
 * The panel's leave guard: registered for the panel's life, it asks only while the page says an
 * edit holds something unsaved, and never after a save (the page says it is clean first).
 */
function useLeaveGuard(onLeaveGuard: PanelProps["onLeaveGuard"]) {
  const dirty = useRef(false);
  const [leaving, setLeaving] = useState<{ go: () => void } | null>(null);
  const [dropped, setDropped] = useState(0);
  useEffect(() => {
    if (!onLeaveGuard) return undefined;
    onLeaveGuard((go) => {
      if (dirty.current) setLeaving({ go });
      else go();
    });
    return () => onLeaveGuard(null);
  }, [onLeaveGuard]);
  const setDirty = useCallback((next: boolean) => {
    dirty.current = next;
  }, []);
  return {
    leaving,
    dropped,
    setDirty,
    keep: () => setLeaving(null),
    discard: () => {
      const go = leaving?.go;
      dirty.current = false;
      setLeaving(null);
      setDropped((count) => count + 1);
      go?.();
    }
  };
}
