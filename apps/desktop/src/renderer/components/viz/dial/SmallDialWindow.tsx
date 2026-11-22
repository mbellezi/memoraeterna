import { useRef, useState, type ReactNode } from "react";
import type { Translator } from "@app/i18n";

import type { ChartView } from "../chart-frame";
import { chartPhase, FullWindow, FullWindowButton, useFullWindow } from "../full-window";
import { ReadoutScroll } from "../readout-scroll";
import { DialView } from "./Dial";
import type { NeighbourhoodLoad } from "./dial-reads";

/**
 * The full window of the small dial (FULLW): the context panel's Grafo tab and the Note page's graph
 * draw a 202 px dial that cannot grow, so its layer shows the Map's own dial of the same note and the
 * same read, with its list and its readout, at its natural size or larger. `children` draws what stands in
 * place (heading, states, the small dial) and receives the full-window button for the right end of
 * the dial's links row, or nothing when there is no dial to expand or the layer is open: the layer's
 * own exit is the only one in there. The layer is kept over a read of the same note again, and ends
 * on an empty or failed read or another note, the focus going to this component's own root.
 */
export function SmallDialWindow({
  t,
  state,
  load,
  scope,
  title,
  onRetry,
  onOpenNote,
  children
}: {
  t: Translator;
  /** The read's state: loading, empty, error or success. */
  state: string;
  load: NeighbourhoodLoad;
  /** The note the dial is of: another note ends the layer. */
  scope: string;
  /** The layer's accessible name: the note's title. */
  title: string;
  onRetry: () => void;
  onOpenNote: (noteId: string) => void;
  children: (corner: ReactNode | undefined) => ReactNode;
}) {
  const full = useFullWindow(chartPhase(state), scope);
  // The dial's own Esc (13-40 neighbours: back to "Leitura"), asked of it before the layer closes.
  const dialEscape = useRef<(() => boolean) | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<ChartView>("chart");
  return (
    <div ref={root} tabIndex={-1} className="outline-none">
      <FullWindow
        t={t}
        {...full.layer}
        fallbackFocus={root}
        onEscape={() => dialEscape.current?.() === true}
        title={title}
      >
        {full.open ? (
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            <ReadoutScroll label={title} fade gutter="scrolling" className="min-w-0">
              <DialView
                t={t}
                load={load}
                onRetry={onRetry}
                onOpenNote={full.leave(onOpenNote)}
                view={view}
                onViewChange={setView}
                escapeRef={dialEscape}
                fit
              />
            </ReadoutScroll>
          </div>
        ) : (
          children(full.corner ? <FullWindowButton t={t} {...full.button} /> : undefined)
        )}
      </FullWindow>
    </div>
  );
}
