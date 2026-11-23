import type { LeaveCopy } from "../../../../components/note-page/NoteLeaveDialog";

/**
 * The Source page's leave guard (D47, frame 8e): the import panel's words ("Sair sem salvar?",
 * "Continuar aqui", "Descartar e sair") with a description of its own. It asks before a close, a
 * Back, a fold or "Cancelar" would drop an edit that was not saved; a save never asks.
 */
export const sourceLeaveCopy: LeaveCopy = {
  title: "import.leave.title",
  description: "sourcePage.inPlaceEdit.leaveDescription",
  keep: "addFlow.importPanel.leave.keep",
  discard: "addFlow.importPanel.leave.discard"
};

/**
 * The conflict's "Descartar minhas mudanças" (E2): the same dialog in its own words, since the
 * person stays on the page ("Descartar suas mudanças?", "Descartar", "Continuar editando").
 */
export const sourceDiscardCopy: LeaveCopy = {
  title: "sourcePage.inPlaceEdit.discardTitle",
  description: "sourcePage.inPlaceEdit.discardDescription",
  keep: "sourcePage.inPlaceEdit.discardKeep",
  discard: "sourcePage.inPlaceEdit.discardConfirm"
};
