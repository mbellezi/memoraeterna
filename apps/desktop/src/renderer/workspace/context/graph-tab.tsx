import { useMemo, useRef, useState } from "react";
import { Link2, Network } from "lucide-react";
import type { Translator } from "@app/i18n";

import { DialView } from "../../components/viz/dial/Dial";
import { buildDialModel, type DialModel } from "../../components/viz/dial/dial-model";
import type { ChartView } from "../../components/viz/chart-frame";
import { FullWindow, FullWindowButton, useFullWindow } from "../../components/viz/full-window";
import { useNeighbourhood, type NeighbourhoodLoad } from "../../components/viz/dial/dial-reads";
import { SmallDial, SmallDialCounts, SmallDialSkeleton } from "../../components/viz/dial/SmallDial";
import { Button } from "../../components/ui/button";
import { LoadingState } from "../../components/ui/skeleton";
import { useObjectChanged } from "../../lib/object-events";
import type { PanelLoadState } from "../PanelFrame";
import { formatView } from "../route";
import {
  ContextEmpty,
  ContextError,
  ContextLink,
  ContextFrame,
  ContextHeading,
  StanceLegend,
  useReportedCount,
  useReportedState,
  type ContextTabProps
} from "./context-parts";

/**
 * The Grafo tab (design §5.1 "Context-panel variant", F6 T212): for a note, the small dial of its
 * connections (`objects.neighborhood`, which stays notes-only, D11), numbered, with a row per
 * number and the way to the Map's full dial; for any other kind the legend and a way to the Map
 * scoped to the object. The list in Conexões has the same connections, and the tab says so.
 */
export const tab = "graph";
export const surface = "context-graph";

/** The state of the graph tab for a note: its read, and whether there is anything to draw. */
export function graphState(
  load: NeighbourhoodLoad,
  model: Pick<DialModel, "neighbours"> | null = null
): PanelLoadState {
  if (load.status === "loading") return "loading";
  if (load.status === "error" || load.status === "missing") return "error";
  return (model ?? buildDialModel(load.answer)).neighbours.length === 0 ? "empty" : "success";
}

export function GraphTab(props: ContextTabProps) {
  return props.kind === "note" ? <NoteGraph {...props} /> : <OtherGraph {...props} />;
}
export { GraphTab as Component };

/** The body of the note's graph for a read: loading, error, the small dial, or why it is empty. */
export function NoteGraphView({
  t,
  load,
  onRetry,
  onOpenNote,
  onOpenMap,
  onCentre,
  onShowList,
  onLink
}: {
  t: Translator;
  load: NeighbourhoodLoad;
  onRetry: () => void;
  onOpenNote: (noteId: string) => void;
  onOpenMap: () => void;
  /** "Centrar nesta nota" in the full window's dial: the Map's Grafo centred on that note. */
  onCentre?: (noteId: string) => void;
  onShowList: () => void;
  /** Starts linking this note to another: what an empty graph offers (the same as an empty Connections). */
  onLink?: () => void;
}) {
  const model = useMemo(
    () =>
      load.status === "ready" ? buildDialModel(load.answer, t("map.grafo.center.untitled")) : null,
    [load, t]
  );
  // The model is built once per read, the state from it (round 3: not on every render).
  const state = graphState(load, model);
  // The dial in the panel is 304 px wide and does not grow: its full window shows the Map's own dial of
  // the same note and the same read, with its list and its readout (FULLW). The layer's own state.
  const full = useFullWindow(state === "success");
  const dialEscape = useRef<(() => boolean) | null>(null);
  // The panel body's own root: where the focus goes when what opened the full window is gone.
  const root = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<ChartView>("chart");
  const leaveNote = full.leave(onOpenNote);
  const leaveMap = full.leave(onOpenMap);
  const leaveCentre = onCentre ? full.leave(onCentre) : undefined;
  return (
    <ContextFrame surface={surface} state={state}>
      <div ref={root} tabIndex={-1} className="outline-none">
        {model && state === "success" ? (
          <header className="mb-3 grid gap-0">
            <h2 className="m-0 text-base font-semibold text-foreground">
              {t("contextPanel.headings.graph.note.title")}
            </h2>
            <SmallDialCounts t={t} model={model} />
          </header>
        ) : (
          <ContextHeading
            title={t("contextPanel.headings.graph.note.title")}
            description={t("contextPanel.headings.graph.note.description")}
          />
        )}
        {state === "loading" ? (
          <LoadingState t={t} delayMs={0}>
            <SmallDialSkeleton />
          </LoadingState>
        ) : state === "error" ? (
          <ContextError t={t} message="contextPanel.errors.graph" kept="note" onRetry={onRetry} />
        ) : state === "empty" ? (
          <ContextEmpty
            action={
              onLink ? (
                <Button variant="secondary" onClick={onLink}>
                  <Link2 aria-hidden="true" />
                  {t("contextPanel.connections.link")}
                </Button>
              ) : (
                <ContextLink onClick={onShowList}>{t("contextPanel.graph.showList")}</ContextLink>
              )
            }
          >
            {t("contextPanel.graph.empty")}
          </ContextEmpty>
        ) : model ? (
          <FullWindow
            t={t}
            {...full.layer}
            fallbackFocus={root}
            onEscape={() => dialEscape.current?.() === true}
            title={model.focus.title}
          >
            <div className={full.open ? "min-h-0 min-w-0 flex-1 overflow-y-auto" : "min-w-0"}>
              {full.open ? (
                <DialView
                  t={t}
                  load={load}
                  onRetry={onRetry}
                  onOpenNote={leaveNote}
                  onCentre={(id) => (leaveCentre ? leaveCentre(id) : leaveMap())}
                  view={view}
                  onViewChange={setView}
                  escapeRef={dialEscape}
                  corner={<FullWindowButton t={t} {...full.button} />}
                />
              ) : (
                <SmallDial
                  t={t}
                  model={model}
                  onOpenNote={onOpenNote}
                  onOpenMap={onOpenMap}
                  onShowList={onShowList}
                  corner={<FullWindowButton t={t} {...full.button} />}
                />
              )}
            </div>
          </FullWindow>
        ) : null}
      </div>
    </ContextFrame>
  );
}

function NoteGraph(props: ContextTabProps) {
  const { t, id, address, active, onOpen, onTab, onLink, onState, onCount } = props;
  const [revision, setRevision] = useState(0);
  // A change to the note (a relation kept, removed or found) draws the dial again.
  useObjectChanged([address], () => setRevision((value) => value + 1), active);
  const { load, retry } = useNeighbourhood(id, active, revision);
  const state = useMemo(() => graphState(load), [load]);
  useReportedState(state, onState);
  useReportedCount(null, onCount);
  return (
    <NoteGraphView
      t={t}
      load={load}
      onRetry={retry}
      onOpenNote={(noteId) => onOpen(`memora://note/${noteId}`)}
      onOpenMap={() =>
        onOpen(formatView({ view: "map", lens: "relations", scope: { kind: "note", id } }))
      }
      onCentre={(noteId) =>
        onOpen(formatView({ view: "map", lens: "relations", scope: { kind: "note", id: noteId } }))
      }
      onShowList={() => onTab?.("connections")}
      {...(onLink ? { onLink: () => onLink(address) } : {})}
    />
  );
}

/** Any other kind: the legend and the way to the Map, scoped to the object (T143). */
function OtherGraph({ t, kind, id, onOpen, onState, onCount }: ContextTabProps) {
  useReportedState("success", onState);
  useReportedCount(null, onCount);
  return (
    <ContextFrame surface={surface} state="success">
      <ContextHeading
        title={t("contextPanel.headings.graph.other.title")}
        description={t("contextPanel.headings.graph.other.description")}
      />
      <p className="m-0 text-xs font-semibold text-secondary-foreground">
        {t("contextPanel.graph.legend")}
      </p>
      <StanceLegend t={t} />
      <div className="mt-4">
        <Button
          variant="secondary"
          onClick={() =>
            onOpen(formatView({ view: "map", lens: "relations", scope: { kind, id } }))
          }
        >
          <Network aria-hidden="true" />
          {t("contextPanel.graph.openMap")}
        </Button>
      </div>
    </ContextFrame>
  );
}
