import type { SourceItemType } from "@app/domain";

import { destinationIds, type DestinationId } from "../../../destinations";
import { formatView, parseViewAddress } from "../../../route";
import type { WorkspaceAction, WorkspaceState } from "../../../state";

/**
 * D46 "One composer": an import panel without a source id, in any destination's stack, is the
 * composer an entry goes to. Add's "Escrever uma nota" and "Colar link", ⌘⇧N and Cmd-K's command
 * focus it when there is one (it then takes the entry's kind if it is empty, keeps its own if it
 * holds text) and open a new one beside the focused panel of Explore otherwise.
 */

export interface OpenComposer {
  destination: DestinationId;
  panel: number;
}

/** Whether an address is a new import (the composer or its start page), not a source's edit. */
export function isComposerAddress(address: string | undefined): boolean {
  if (!address) return false;
  const view = parseViewAddress(address);
  return view?.view === "import" && !view.sourceId;
}

/** The open composer, the current destination's first; null when no stack holds one. */
export function openComposerPanel(state: WorkspaceState): OpenComposer | null {
  const order: DestinationId[] =
    state.destination === "settings"
      ? [...destinationIds]
      : [state.destination, ...destinationIds.filter((id) => id !== state.destination)];
  for (const destination of order) {
    const panels = state.stacks[destination].panels;
    const panel = panels.findIndex((item) => isComposerAddress(item.history[item.index]));
    if (panel !== -1) return { destination, panel };
  }
  return null;
}

/**
 * What an entry dispatches: the open composer's destination and panel focused, or the import panel
 * opened on the kind beside Explore's focused panel (the address names the entry, `kind=`).
 */
export function composerEntryActions(
  state: WorkspaceState,
  kind: SourceItemType
): { actions: WorkspaceAction[]; reused: boolean } {
  const open = openComposerPanel(state);
  if (open)
    return {
      actions: [
        { type: "go", destination: open.destination },
        { type: "focus", panel: open.panel }
      ],
      reused: true
    };
  return {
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
