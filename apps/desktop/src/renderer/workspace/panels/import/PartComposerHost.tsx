import { useCallback, useEffect, useMemo, useState } from "react";
import { formatObjectAddress, SourceDescriptorSchema } from "@app/domain";
import type { Translator } from "@app/i18n";

import { Button } from "../../../components/ui/button";
import { EmptyState } from "../../../components/ui/empty-state";
import { LoadingState } from "../../../components/ui/skeleton";
import type { PanelLoadState } from "../../PanelFrame";
import type { PartPanel } from "./composer/composer-save";
import { removeDraft } from "./composer/draft-store";
import {
  advancePartContext,
  readPartContext,
  type PartContext,
  type PartContextRead
} from "./composer/part-context";
import { panelTitleKeys } from "./composer/PartFields";
import { forgetContainer } from "./composer/recents";
import { panelIdOf } from "./composer/composer-session";
import { focusPartRow, workbenchStatus } from "./composer/workbench-status";
import { ImportPanelNext } from "./ImportPanelNext";
import { ImportErrorPage, ImportSkeleton } from "./page-parts";

/**
 * The part composer's host (D47, T239): `memora://import?parent=<id>`. It reads the container and
 * its parts (`part-context.ts`), with the panel's loading, error and gone states, and mounts D46's
 * composer filled in by the part rules. ⌘↵ lands back on the container, announces the save and
 * focuses the new row; ⌘⇧↵ keeps the parent and advances the number. A container that is gone
 * takes its draft and its recent entry with it.
 */
export function PartComposerHost({
  t,
  parentId,
  planSlot = null,
  active,
  onState,
  onOpen,
  onDirtyChange,
  onCancel,
  portal = true,
  initial
}: {
  t: Translator;
  parentId: string;
  /** The plan row the composer opens on (`&slot=<index>`, a planned row's "Escrever"), or null. */
  planSlot?: number | null;
  active: boolean;
  onState: (state: PanelLoadState) => void;
  onOpen: (address: string, options?: { replace?: boolean }) => void;
  onDirtyChange?: (dirty: boolean) => void;
  onCancel?: () => void;
  portal?: boolean;
  /** Screens and tests: the read's answer, so nothing is read. */
  initial?: PartContextRead;
}) {
  const [attempt, setAttempt] = useState(0);
  const [read, setRead] = useState<{ attempt: number; value: PartContextRead } | null>(
    initial ? { attempt: 0, value: initial } : null
  );
  const [context, setContext] = useState<PartContext | null>(
    initial?.status === "ready" ? initial.context : null
  );
  useEffect(() => {
    if (!active || initial || read?.attempt === attempt) return undefined;
    let live = true;
    void readPartContext(parentId, window.app, planSlot).then((value) => {
      if (!live) return;
      if (value.status === "gone") {
        // A draft whose parent is gone is dropped on read (spec 3.13), and so is its recent entry.
        removeDraft(parentId);
        forgetContainer(parentId);
      }
      setRead({ attempt, value });
      setContext(value.status === "ready" ? value.context : null);
    });
    return () => {
      live = false;
    };
  }, [active, attempt, initial, parentId, planSlot, read?.attempt]);

  const status = read?.attempt === attempt ? read.value.status : "loading";
  const state: PanelLoadState =
    status === "ready"
      ? "success"
      : status === "gone"
        ? "empty"
        : status === "error"
          ? "error"
          : "loading";
  useEffect(() => onState(state), [onState, state]);

  const containerId = context?.container.id ?? parentId;
  const onSaved = useCallback(
    // `panelId`: the composer's panel, read when the save started (the panel keeps its id when its
    // address is replaced); without it, where the focus is now.
    (partId: string, announcement: string, savedFrom?: string | null) => {
      const panelId = savedFrom ?? panelIdOf(globalThis.document?.activeElement ?? null);
      onDirtyChange?.(false);
      onOpen(formatObjectAddress({ kind: "source", id: containerId }), { replace: true });
      workbenchStatus.announce(announcement);
      focusPartRow(partId, 2000, undefined, panelId);
    },
    [containerId, onDirtyChange, onOpen]
  );
  const onUseLanguage = useCallback(
    async (language: string) => {
      if (!context) return false;
      const descriptor = SourceDescriptorSchema.safeParse({
        ...context.container.descriptor,
        language
      });
      if (!descriptor.success) return false;
      try {
        await window.app.ingestion.editSource({
          sourceItemId: context.container.id,
          expectedUpdatedAt: context.container.updatedAt,
          descriptor: descriptor.data
        });
        // The next part inherits it; the one on screen already shows it.
        setContext((current) =>
          current
            ? {
                ...current,
                container: {
                  ...current.container,
                  language,
                  descriptor: { ...current.container.descriptor, language }
                }
              }
            : current
        );
        return true;
      } catch {
        return false;
      }
    },
    [context]
  );
  const part = useMemo<PartPanel | null>(
    () =>
      context
        ? {
            context,
            advance: (saved) =>
              setContext((current) => (current ? advancePartContext(current, saved) : current)),
            onSaved,
            onOpenSibling: (id) => onOpen(formatObjectAddress({ kind: "source", id })),
            onUseLanguage
          }
        : null,
    [context, onOpen, onSaved, onUseLanguage]
  );

  if (status === "loading" || (status === "ready" && !part))
    return (
      <LoadingState t={t}>
        <ImportSkeleton variant="compose" />
      </LoadingState>
    );
  if (status === "error")
    return (
      <ImportErrorPage
        t={t}
        surface="import"
        place={t(panelTitleKeys.chapters)}
        title={t("import.flow.openFailedTitle")}
        reason={t("import.flow.openFailed")}
        onRetry={() => setAttempt((value) => value + 1)}
        {...(onCancel ? { onClose: onCancel } : {})}
      />
    );
  if (status === "gone" || !part)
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
  return (
    <ImportPanelNext
      t={t}
      active={active}
      // No lookup runs on a part (D47): its details come from its book.
      metadataEnrichmentEnabled={false}
      onSaved={(id) => onOpen(formatObjectAddress({ kind: "source", id }), { replace: true })}
      onOpenSource={(id) => onOpen(formatObjectAddress({ kind: "source", id }))}
      portal={portal}
      part={part}
      {...(onCancel ? { onCancel } : {})}
      {...(onDirtyChange ? { onDirtyChange } : {})}
    />
  );
}
