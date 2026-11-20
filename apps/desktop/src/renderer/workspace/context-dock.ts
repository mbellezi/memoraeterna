import { createContext, useContext } from "react";

import type { ContextTabId } from "./state";

/**
 * What the stack's panels know of the context panel. `docked`: whether it is docked beside the
 * stack (from 1280 px, while it is on; below that it is a 40 px strip, and with it hidden nothing
 * lists a page's relations). A note's body reads it: while the panel is docked the body shows the
 * stance summary, and otherwise the full list of relations (design record 5.6, 6.3, amendment A2).
 * `onLink`: how "Ligar a outra nota" starts linking a note (the address of the note to link), the
 * same action the panel's own empty Conexões offers; null where nothing can start it. `onShowTab`:
 * shows the panel on one of its tabs for the focused object, as ⌥1-⌥6 do (the panel shown when it
 * is hidden, the strip's overlay opened below 1280 px): "Ver no Histórico" on a page's done strip
 * (design record §6.2); null where there is no panel to show. The shell provides the value; until
 * the context panel exists nothing is docked.
 */
export interface ContextDock {
  docked: boolean;
  onLink: ((address: string) => void) | null;
  onShowTab?: ((tab: ContextTabId) => void) | null;
}

export const ContextDockContext = createContext<ContextDock>({
  docked: false,
  onLink: null,
  onShowTab: null
});

export function useContextDocked(): boolean {
  return useContext(ContextDockContext).docked;
}

/** How a note's body starts linking it to another note; null when nothing can. */
export function useContextLink(): ContextDock["onLink"] {
  return useContext(ContextDockContext).onLink;
}

/** How a page shows the context panel on one of its tabs; null when there is no panel. */
export function useContextShowTab(): ((tab: ContextTabId) => void) | null {
  return useContext(ContextDockContext).onShowTab ?? null;
}
