import { useCallback, useEffect, useRef, useState } from "react";
import { formatObjectAddress, type ObjectSummary } from "@app/domain";
import type { Translator } from "@app/i18n";

import { NoteLeaveDialog, type LeaveCopy } from "../../components/note-page/NoteLeaveDialog";
import type { PanelProps } from "../PanelStack";
import { parseViewAddress } from "../route";
import { knownContainerType } from "./import/composer/part-context";
import { panelTitleKeys } from "./import/composer/PartFields";
import { partUnitOf } from "./import/composer/part-rules";
import { manualDraftKeyOf, readDraft } from "./import/composer/draft-store";
import {
  composerKindOf,
  editedSourceId,
  ImportHost,
  manualDraftOf,
  partParentId
} from "./import/ImportHost";
import { requestEdit } from "./source/edit/edit-intent";

/**
 * The import panel (D20, T208): the rebuilt import in the panel stack. A new import is
 * `memora://import` (Adicionar's "Mais opções de importação…" opens it). A source is edited where
 * it is shown (D47, T241): the old edit address, `memora://import?source=<id>`, opens that source's
 * page with its form open, by a one-shot intent, in place of this panel (A5). The pages themselves,
 * with their loading, error and gone states, are `import/ImportHost.tsx`'s; this module keeps what
 * only the stack knows: the panel's title and the leave guard that asks before a close, a Back or a
 * fold into a spine drops what was entered.
 */

export const kind = "import";

export function match(address: string): boolean {
  return parseViewAddress(address)?.view === "import";
}

/**
 * "Importar"; the composer's own title when an entry opened it on a kind (D46): "Nova nota" from
 * "Escrever uma nota" and ⌘⇧N, "Novo link" from "Colar link", "Novo livro" from the catalogue. The
 * old edit address is never titled: it gives way to the source's page at once (A5).
 */
/** A kept manual draft's kind (F7): its panel is titled as the entry that wrote it ("Nova nota"). */
function keptDraftKind(address: string) {
  const param = manualDraftOf(address);
  const key = param ? manualDraftKeyOf(param) : null;
  return key ? (readDraft(key)?.kind ?? null) : null;
}

export function title(_summary: ObjectSummary | null, t: Translator, address?: string): string {
  // A part composer is titled by its part (D47): "Novo capítulo", "Nova seção", "Novo artigo".
  const parent = address ? partParentId(address) : null;
  if (parent) return t(panelTitleKeys[partUnitOf(knownContainerType(parent) ?? "Book")]);
  switch (address ? (composerKindOf(address) ?? keptDraftKind(address)) : null) {
    case "PersonalNote":
    case "DailyNote":
      return t("import.composer.panelTitle");
    case "WebArticle":
    case "Video":
      return t("import.composer.panelTitleLink");
    case "Book":
      return t("import.composer.panelTitleBook");
    // The header follows the kind (T237's round-4 polish): "Nova edição de periódico".
    case "PeriodicalIssue":
      return t("import.part.containerTitle.PeriodicalIssue");
    case "AcademicPaper":
      return t("import.part.containerTitle.AcademicPaper");
    default:
      return t("import.flow.panelTitle");
  }
}

/** The import has no compact form: where it would be the previous panel it is a spine. */
export const compact = false;

const leaveCopy: LeaveCopy = {
  title: "addFlow.importPanel.leave.title",
  description: "addFlow.importPanel.leave.description",
  keep: "addFlow.importPanel.leave.keep",
  discard: "addFlow.importPanel.leave.discard"
};

/**
 * The panels hold a long form or a composed text, so the panel registers a leave guard: a close, a
 * Back or a fold into a spine asks first while something was entered (the host says so through
 * `onDirtyChange`), and never after a save, which replaces the panel on purpose.
 */
function useLeaveGuard(onLeaveGuard: PanelProps["onLeaveGuard"]) {
  const dirty = useRef(false);
  const [leaving, setLeaving] = useState<{ go: () => void } | null>(null);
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
    setDirty,
    keep: () => setLeaving(null),
    discard: () => {
      const go = leaving?.go;
      dirty.current = false;
      setLeaving(null);
      go?.();
    }
  };
}

/**
 * `memora://import?source=<id>` (D47 A5): the page of that source opens in this panel's place, its
 * form open once (the intent is spent by the page that opens on it; a reload shows it closed).
 */
function useEditRedirect(
  sourceId: string | null,
  onRedirect: PanelProps["onRedirect"],
  onOpen: PanelProps["onOpen"],
  onState: PanelProps["onState"]
) {
  useEffect(() => {
    if (!sourceId) return;
    onState("loading");
    requestEdit(sourceId, "form");
    const target = formatObjectAddress({ kind: "source", id: sourceId });
    if (onRedirect) onRedirect(target);
    else onOpen(target, { replace: true });
    // Once per address: the redirect replaces this panel.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceId]);
}

export function Component({
  t,
  address,
  active,
  onState,
  onOpen,
  onClose,
  onRedirect,
  onLeaveGuard
}: PanelProps) {
  const guard = useLeaveGuard(onLeaveGuard);
  const edited = editedSourceId(address);
  useEditRedirect(edited, onRedirect, onOpen, onState);
  if (edited) return null;
  return (
    <>
      <ImportHost
        t={t}
        address={address}
        active={active}
        onState={onState}
        onOpen={onOpen}
        onDirtyChange={guard.setDirty}
        {...(onClose ? { onCancel: onClose } : {})}
      />
      {guard.leaving ? (
        <NoteLeaveDialog
          t={t}
          copy={leaveCopy}
          onKeepEditing={guard.keep}
          onDiscard={guard.discard}
        />
      ) : null}
    </>
  );
}
