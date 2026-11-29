import type { SourceItemType } from "@app/domain";

import { showImportPanelActions } from "../../../add/add-navigation";
import { destinationIds, type DestinationId } from "../../../destinations";
import { formatView, parseViewAddress } from "../../../route";
import type { WorkspaceAction, WorkspaceState } from "../../../state";
import { noParentDraftKey } from "./draft-store";

/**
 * D46 "One composer", amended by D47: one composer per draft key. The no-parent composer (an import
 * panel with neither a source nor a parent, in any destination's stack) is the one Add's "Escrever
 * uma nota" and "Colar link", ⌘⇧N and Cmd-K's command go to: they focus it when there is one (it then
 * takes the entry's kind if it is empty, keeps its own if it holds text) and open a new one beside
 * the focused panel of Explore otherwise. A part composer (`import?parent=<id>`) is its container's:
 * an entry for the same container focuses it, another container's opens its own beside it, and a
 * no-parent entry never reaches it (so it never re-kinds a part).
 */

export interface OpenComposer {
  destination: DestinationId;
  panel: number;
}

/**
 * The draft key a new import's address writes under: `none` for the no-parent composer (or its start
 * page), the container's id for a part composer; null for a source's edit or another address.
 */
export function composerKeyOf(address: string | undefined): string | null {
  if (!address) return null;
  const view = parseViewAddress(address);
  if (view?.view !== "import" || view.sourceId) return null;
  // A composer opened on a kept draft (F7) is that draft's: an entry never re-kinds it, and opening
  // the same draft again focuses it.
  if (view.draft) return `draft:${view.draft}`;
  return view.parentId ?? noParentDraftKey;
}

/** The address that continues a kept manual draft, and the key its open composer has (F7). */
export function draftComposerKey(param: string): string {
  return `draft:${param}`;
}

/** Whether an address is the no-parent composer or its start page (not a part's, not an edit). */
export function isComposerAddress(address: string | undefined): boolean {
  return composerKeyOf(address) === noParentDraftKey;
}

/** The open composer of a draft key, the current destination's first; null when no stack holds one. */
export function openComposerPanel(
  state: WorkspaceState,
  key: string = noParentDraftKey
): OpenComposer | null {
  const order: DestinationId[] =
    state.destination === "settings"
      ? [...destinationIds]
      : [state.destination, ...destinationIds.filter((id) => id !== state.destination)];
  for (const destination of order) {
    const panels = state.stacks[destination].panels;
    const panel = panels.findIndex((item) => composerKeyOf(item.history[item.index]) === key);
    if (panel !== -1) return { destination, panel };
  }
  return null;
}

const focusActions = (open: OpenComposer): WorkspaceAction[] => [
  { type: "go", destination: open.destination },
  { type: "focus", panel: open.panel }
];

const panelIdOf = (state: WorkspaceState, open: OpenComposer) =>
  state.stacks[open.destination].panels[open.panel]?.id ?? null;

/**
 * "Mais opções de importação…" and the window's import without a kind: the open import panel (the
 * composer or its start page) focused, with what it holds, or the start page opened beside Explore's
 * focused panel. Never a second one: its manual origin would mount a second composer that restores
 * the same draft, and each would save it.
 */
export function importPanelActions(state: WorkspaceState): {
  actions: WorkspaceAction[];
  reused: boolean;
} {
  const open = openComposerPanel(state);
  if (open) return { actions: focusActions(open), reused: true };
  return { actions: showImportPanelActions(state.stacks.explore.focus), reused: false };
}

/**
 * What an entry dispatches: the open composer's destination and panel focused, or the import panel
 * opened on the kind beside Explore's focused panel (the address names the entry, `kind=`). When a
 * composer is reused, `target` is its panel's id, so the entry goes to the composer focused and to
 * no other (`composerSession.enter`).
 */
export function composerEntryActions(
  state: WorkspaceState,
  kind: SourceItemType
): { actions: WorkspaceAction[]; reused: boolean; target: string | null } {
  const open = openComposerPanel(state);
  if (open) return { actions: focusActions(open), reused: true, target: panelIdOf(state, open) };
  return {
    target: null,
    actions: [
      { type: "go", destination: "explore" },
      {
        type: "open",
        address: formatView({ view: "import", kind }),
        from: state.stacks.explore.focus,
        mode: "push"
      }
    ],
    reused: false
  };
}

/**
 * A kept manual draft continued (the entry's list, the Library's drafts; F7): its composer focused
 * when it is open, else opened on `import?draft=<value>` beside Explore's focused panel.
 */
export function draftEntryActions(
  state: WorkspaceState,
  param: string
): { actions: WorkspaceAction[]; reused: boolean } {
  const open = openComposerPanel(state, draftComposerKey(param));
  if (open) return { actions: focusActions(open), reused: true };
  return {
    actions: [
      { type: "go", destination: "explore" },
      {
        type: "open",
        address: formatView({ view: "import", draft: param }),
        from: state.stacks.explore.focus,
        mode: "push"
      }
    ],
    reused: false
  };
}

/**
 * A new part of a container (Add's "Continuar" rows, Cmd-K's commands, ⌘⌥N; D47): that container's
 * part composer focused when it is open (with its text and its draft), else opened on
 * `import?parent=<id>` beside Explore's focused panel. `target` names the reused panel, so the app
 * puts the focus in its text.
 */
/**
 * Puts the focus in the text of the composer in panel `panelId` once the panel is focused (the next
 * frame): the reused part composer of `partEntryActions`. A panel id the selector cannot carry as it
 * is is ignored; nothing is escaped.
 */
export function focusComposerText(
  panelId: string,
  root: () => ParentNode | null = () => globalThis.document ?? null
): void {
  if (!/^[\w:-]+$/u.test(panelId)) return;
  const focus = () =>
    root()
      ?.querySelector<HTMLElement>(`[data-panel-id="${panelId}"] [data-field="compose-text"]`)
      ?.focus();
  if (typeof globalThis.requestAnimationFrame === "function")
    globalThis.requestAnimationFrame(focus);
  else focus();
}

export function partEntryActions(
  state: WorkspaceState,
  parentId: string,
  /** A plan row to open on (the workbench's planned row); an open composer keeps what it holds. */
  slot?: number
): { actions: WorkspaceAction[]; reused: boolean; target: string | null } {
  const open = openComposerPanel(state, parentId.toLowerCase());
  if (open) return { actions: focusActions(open), reused: true, target: panelIdOf(state, open) };
  return {
    target: null,
    actions: [
      { type: "go", destination: "explore" },
      {
        type: "open",
        address: formatView({ view: "import", parentId, ...(slot === undefined ? {} : { slot }) }),
        from: state.stacks.explore.focus,
        mode: "push"
      }
    ],
    reused: false
  };
}
