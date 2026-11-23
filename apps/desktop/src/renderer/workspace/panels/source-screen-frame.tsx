import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";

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
 * Screens only: what the mode's fixtures hand a seeded page (`"screens.seed"`), so one module draws
 * its success and its empty as two moments of the feature (T242 G5: the planner with a paste, and
 * the planner opened on nothing). Only the fake `window.app` answers this path; null while it waits
 * (loading) or when it fails (error).
 */
export function useModeSeed<T>(): T | null {
  const [seed, setSeed] = useState<T | null>(null);
  useEffect(() => {
    let live = true;
    const app = window.app as unknown as { screens: { seed: () => Promise<T> } };
    app.screens.seed().then(
      (value) => live && setSeed(value),
      () => undefined
    );
    return () => {
      live = false;
    };
  }, []);
  return seed;
}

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
  opener,
  workbenchState = false
}: {
  surface: string;
  address: string;
  title: string;
  /** Where the panel was reached from (a Question, for a citation's landing). */
  opener?: string;
  /**
   * The workbench's screens (T240): once the page itself is there, the frame reports the parts
   * list's own state (`data-workbench-state`: its loading, empty and error), so the screens tool
   * captures the list's four states on a page that read.
   */
  workbenchState?: boolean;
}) {
  const [panelState, setState] = useState<PanelLoadState>("loading");
  const [listState, setListState] = useState<PanelLoadState | null>(null);
  const desk = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = desk.current;
    if (!workbenchState || !node || typeof MutationObserver === "undefined") return undefined;
    const read = () => {
      const value = node
        .querySelector("[data-workbench-state]")
        ?.getAttribute("data-workbench-state");
      setListState(
        value === "loading" || value === "empty" || value === "error" || value === "success"
          ? value
          : null
      );
    };
    read();
    const observer = new MutationObserver(read);
    observer.observe(node, { subtree: true, childList: true, attributes: true });
    return () => observer.disconnect();
  }, [workbenchState]);
  const state = panelState === "success" && listState ? listState : panelState;
  const [place, setPlace] = useState<RibbonPlace>("placed");
  const [focusMode, setFocusMode] = useState(false);
  const report = useCallback((next: PanelLoadState) => setState(next), []);
  const width = useViewportWidth();
  return (
    <div
      ref={desk}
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
