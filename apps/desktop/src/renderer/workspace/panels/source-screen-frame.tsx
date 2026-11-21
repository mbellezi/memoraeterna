import { useCallback, useState, type CSSProperties } from "react";

import { ContextDockContext } from "../context-dock";
import type { RibbonPlace } from "../PathRibbon";
import { screenContextDock } from "./panel-screen-parts";
import { PanelFrame, type PanelLoadState } from "../PanelFrame";
import { screenTranslator } from "../screen-locale";
import { layoutCustomProperties } from "../shell-model";
import { useViewportWidth } from "../use-workspace";
import { Component } from "./source.panel";

const t = screenTranslator();
const noop = () => undefined;

/**
 * The real Source panel in its real frame, on the desk beside one spine, for the Source screens:
 * the frame writes the state the panel reports and draws the ribbon from `objects.locate`; the
 * panel reads the source and its strip through the fake `window.app`. The frame's surface id is
 * the screen's.
 */
export function FramedSource({
  surface,
  address,
  title,
  opener
}: {
  surface: string;
  address: string;
  title: string;
  /** Where the panel was reached from (a Question, for a citation's landing). */
  opener?: string;
}) {
  const [state, setState] = useState<PanelLoadState>("loading");
  const [place, setPlace] = useState<RibbonPlace>("placed");
  const [focusMode, setFocusMode] = useState(false);
  const report = useCallback((next: PanelLoadState) => setState(next), []);
  const width = useViewportWidth();
  return (
    <div
      className="flex h-full bg-background"
      style={layoutCustomProperties(width) as CSSProperties}
    >
      <div className="w-(--spine-w) shrink-0 border-r border-border" aria-hidden="true" />
      <div className="flex min-w-0 flex-1">
        <PanelFrame
          t={t}
          surface={surface}
          address={address}
          kind="source"
          kindLabel={t("objects.kinds.source")}
          title={title}
          mode="full"
          top
          state={state}
          canBack={false}
          canForward={false}
          onBack={noop}
          onForward={noop}
          onClose={noop}
          focusMode={focusMode}
          onToggleFocusMode={() => setFocusMode((value) => !value)}
          onPin={noop}
          onOpen={noop}
          ribbonPlace={place}
        >
          <ContextDockContext.Provider value={screenContextDock}>
            <Component
              t={t}
              address={address}
              mode="full"
              active
              onState={report}
              onPlace={(next) => setPlace(next.place)}
              onOpen={noop}
              onBack={noop}
              {...(opener ? { opener } : {})}
            />
          </ContextDockContext.Provider>
        </PanelFrame>
      </div>
    </div>
  );
}
