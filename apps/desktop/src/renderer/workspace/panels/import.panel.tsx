import { useCallback, useEffect, useRef, useState } from "react";
import type { ObjectSummary } from "@app/domain";
import type { Translator } from "@app/i18n";

import { NoteLeaveDialog, type LeaveCopy } from "../../components/note-page/NoteLeaveDialog";
import type { PanelProps } from "../PanelStack";
import { parseViewAddress } from "../route";
import { knownContainerType } from "./import/composer/part-context";
import { panelTitleKeys } from "./import/composer/PartFields";
import { partUnitOf } from "./import/composer/part-rules";
import { composerKindOf, editedSourceId, ImportHost, partParentId } from "./import/ImportHost";

/**
 * The import panel (D20, T208): the rebuilt import in the panel stack. A new import is
 * `memora://import` (Adicionar's "Mais opções de importação…" opens it) and the Source panel's
 * "Editar" opens `memora://import?source=<id>`, the one form that edits that source. The pages
 * themselves, with their loading, error and gone states, are `import/ImportHost.tsx`'s; this module
 * keeps what only the stack knows: the panel's title and the leave guard that asks before a close,
 * a Back or a fold into a spine drops what was entered.
 */

export const kind = "import";

export function match(address: string): boolean {
  return parseViewAddress(address)?.view === "import";
}

/**
 * "Importar"; "Editar fonte" when the panel edits a source (the form is not titled as an import);
 * the composer's own title when an entry opened it on a kind (D46): "Nova nota" from "Escrever uma
 * nota" and ⌘⇧N, "Novo link" from "Colar link", "Novo livro" from the catalogue.
 */
export function title(_summary: ObjectSummary | null, t: Translator, address?: string): string {
  if (address && editedSourceId(address)) return t("addFlow.importPanel.editTitle");
  // A part composer is titled by its part (D47): "Novo capítulo", "Nova seção", "Novo artigo".
  const parent = address ? partParentId(address) : null;
  if (parent) return t(panelTitleKeys[partUnitOf(knownContainerType(parent) ?? "Book")]);
  switch (address ? composerKindOf(address) : null) {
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

/** The edit form's own question (`SourceEditForm`'s Esc): one wording for every way out of an edit. */
const editLeaveCopy: LeaveCopy = {
  title: "import.leave.title",
  description: "import.leave.editBody",
  keep: "shell.actions.cancel",
  discard: "import.leave.confirm"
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

export function Component({
  t,
  address,
  active,
  onState,
  onOpen,
  onClose,
  onLeaveGuard
}: PanelProps) {
  const guard = useLeaveGuard(onLeaveGuard);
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
          copy={editedSourceId(address) ? editLeaveCopy : leaveCopy}
          onKeepEditing={guard.keep}
          onDiscard={guard.discard}
        />
      ) : null}
    </>
  );
}
