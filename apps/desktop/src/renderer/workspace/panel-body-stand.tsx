import type { CSSProperties, ReactNode } from "react";

import { layoutCustomProperties } from "./shell-model";

/**
 * The panel body's height chain for the screens of pages that the app only ever shows inside a
 * panel (the note and topic pages): the window gives the panel its height (`h-full min-h-0`) and
 * the long page scrolls inside the body, the same element chain as `PanelFrame`'s body, so a
 * capture shows the top of the page and the panel's bottom edge instead of a page that grew past
 * the window. A screen-only helper: the app mounts the real `PanelFrame`.
 */
export function PanelBodyStand({ children }: { children: ReactNode }) {
  return (
    <div
      className="flex h-full min-h-0 w-full min-w-0 flex-col bg-surface"
      style={layoutCustomProperties(window.innerWidth) as CSSProperties}
    >
      <div className="relative min-h-0 flex-1 overflow-auto px-(--top-pl) pt-5 pb-12">
        {children}
      </div>
    </div>
  );
}
