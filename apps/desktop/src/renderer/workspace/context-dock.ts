import { createContext, useContext } from "react";

/**
 * What the stack's panels know of the context panel. `docked`: whether it is docked beside the
 * stack (from 1280 px, while it is on; below that it is a 40 px strip, and with it hidden nothing
 * lists a page's relations). A note's body reads it: while the panel is docked the body shows the
 * stance summary, and otherwise the full list of relations (design record 5.6, 6.3, amendment A2).
 * `onLink`: how "Ligar a outra nota" starts linking a note (the address of the note to link), the
 * same action the panel's own empty Conexões offers; null where nothing can start it. The shell
 * provides the value; until the context panel exists nothing is docked.
 */
export interface ContextDock {
  docked: boolean;
  onLink: ((address: string) => void) | null;
}

export const ContextDockContext = createContext<ContextDock>({ docked: false, onLink: null });

export function useContextDocked(): boolean {
  return useContext(ContextDockContext).docked;
}

/** How a note's body starts linking it to another note; null when nothing can. */
export function useContextLink(): ContextDock["onLink"] {
  return useContext(ContextDockContext).onLink;
}
