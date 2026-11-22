import { dialogOrMenuOnScreen } from "../../lib/close-panel";
import { anyLayerOpen, isInsideLayer } from "../../lib/page-layers";
import { keymap } from "../keymap";

/** A keydown as the ⌘⇧N listener reads it. */
export type NewNoteKeyDown = Pick<
  KeyboardEvent,
  | "key"
  | "code"
  | "metaKey"
  | "ctrlKey"
  | "shiftKey"
  | "altKey"
  | "isComposing"
  | "target"
  | "defaultPrevented"
  | "repeat"
  | "preventDefault"
>;

/**
 * ⌘⇧N, "Escrever uma nota" (D46): handled in the renderer as Cmd-Y is, since the File menu's row
 * is counted (D43, `rules/frontend.md`). It works from anywhere in the page, a text field included
 * (the key types nothing), once per press, and never under a full-window layer or behind a dialog
 * or an open menu, which own the keys. True when it took the key.
 */
export function newNoteKeyDown(event: NewNoteKeyDown, open: () => void): boolean {
  return composerKeyDown(event, "newNote", open);
}

/**
 * ⌘⌥N, a new part of the most recent container (D47): read like ⌘⇧N, from anywhere, once per
 * press, never under a layer, a dialog or an open menu. True when it took the key.
 */
export function newPartKeyDown(event: NewNoteKeyDown, open: () => void): boolean {
  return composerKeyDown(event, "newPart", open);
}

function composerKeyDown(
  event: NewNoteKeyDown,
  command: "newNote" | "newPart",
  open: () => void
): boolean {
  if (event.defaultPrevented || event.repeat) return false;
  const result = keymap({
    key: event.key,
    code: event.code,
    metaKey: event.metaKey,
    ctrlKey: event.ctrlKey,
    shiftKey: event.shiftKey,
    altKey: event.altKey,
    isComposing: event.isComposing
  });
  if (result?.type !== command) return false;
  if (anyLayerOpen() || isInsideLayer(event.target) || dialogOrMenuOnScreen()) return false;
  event.preventDefault();
  open();
  return true;
}
