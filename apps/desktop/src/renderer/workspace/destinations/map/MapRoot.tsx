import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Globe, Network, Waypoints } from "lucide-react";
import { formatObjectAddress, parseObjectAddress } from "@app/domain";

import { anyLayerOpen } from "../../../lib/page-layers";
import { subscribeWindowNavigation } from "../../../lib/window-navigation";
import type { PanelLoadState } from "../../PanelFrame";
import type { PanelProps } from "../../PanelStack";
import { ToggleGroup, ToggleGroupItem } from "../../../components/ui/toggle-group";
import { formatView, mapDefaultLens, parseViewAddress, type MapLens } from "../../route";
import { AtlasLens } from "./atlas/AtlasLens";
import { RamoLens, type RamoScope } from "./branch/RamoLens";
import { libraryConfig } from "./library/library-config";
import { LibraryGraphLens } from "./library/LibraryGraphLens";
import type { LivingLayoutFactory } from "../../../components/graph/living/contract";
import type { BranchScope } from "./relations/branch-model";
import type { BranchLayoutFactory } from "./relations/RelationsCanvas";
import { RelationsLens } from "./relations/RelationsLens";
import { ShapeScreen } from "./shape/ShapeScreen";
import { panelDomId, tabDomId, ViewSwitch } from "./shape/ViewSwitch";

/**
 * The Map destination's root (design record §7.5): the title, the lenses of the tree and the lens
 * itself. The tab is part of the root's address (`memora://view/map/<lens>`), so the stack
 * remembers it, across starts too. The Grafo is the first tab and the one a new workspace opens on,
 * with the whole library as a globe (the owner's request of 2026-12-10). "Árvore" (`shape`) is the size and health of the tree; "Ramo" (`branch`, F6 T216)
 * one branch as an outline with the selected note's connections; "Grafo" (`relations`) the
 * connections among the notes of one branch (a topic, or the source the Map was opened for), or of
 * the whole library (F7, the owner's request of 2026-12-10): its scope switch chooses "Um ramo"
 * (`relations`), "Todos os ramos" (`web`) or "Globo 3D" (`globe`), and the tab opens the scope the
 * person used last unless the Map was opened for an object. As the previous panel the root shows the
 * tree's table whatever the tab. The root reports its own `data-surface` and `data-state`, as the
 * stack draws no frame around a root.
 */

export const surfaceId = "destination-map";
/** The root as the previous panel of a stack: its table alone, reported as a surface of its own. */
export const compactSurfaceId = "destination-map-compact";
/** The screens tool's one-level tree (the live library's shape), reported as a surface of its own. */
export const oneLevelSurfaceId = "destination-map-one-level";

/** The Grafo's scopes: one branch, the whole library in the plane, the whole library as a globe. */
export const graphScopes = ["relations", "web", "globe"] as const satisfies readonly MapLens[];
export type GraphScope = (typeof graphScopes)[number];

const isGraphScope = (lens: MapLens): lens is GraphScope =>
  (graphScopes as readonly string[]).includes(lens);

/** The scope the Grafo opens on until the person chooses one: the whole library as a globe. */
export const defaultGraphScope: GraphScope = "globe";

/** The scope of the Grafo the person used last on this device; the globe until one is chosen. */
export function storedGraphScope(): GraphScope {
  try {
    const stored = window.localStorage.getItem(libraryConfig.scopeStorageKey);
    return graphScopes.find((scope) => scope === stored) ?? defaultGraphScope;
  } catch {
    return defaultGraphScope;
  }
}

function storeGraphScope(scope: GraphScope): void {
  try {
    window.localStorage.setItem(libraryConfig.scopeStorageKey, scope);
  } catch {
    // The choice is a convenience of this device: without storage it lasts the visit.
  }
}

/**
 * The lens and the object the Map was opened for, read from the root's address; an address that
 * names no Map view lands on the lens a new workspace opens on. A note scope is the dial's centre
 * (F6 T212, "Centro: uma nota", the Grafo's default when the Map is opened from a note):
 * `center` names it on every lens, so the switch between lenses keeps it.
 */
export function readMapAddress(address: string): {
  lens: MapLens;
  scope: string | null;
  /** Present only when the scope is a note. */
  center?: string;
} {
  const view = parseViewAddress(address);
  if (view?.view !== "map") return { lens: mapDefaultLens, scope: null };
  return {
    lens: view.lens,
    scope: view.scope ? formatObjectAddress({ kind: view.scope.kind, id: view.scope.id }) : null,
    ...(view.scope?.kind === "note" ? { center: view.scope.id } : {})
  };
}

/** The title of an object, read once for the zoom-out band; null while unread or unnamed. */
function useTitle(address: string | null): string | null {
  const [read, setRead] = useState<{ address: string; title: string | null } | null>(null);
  useEffect(() => {
    if (address === null) return undefined;
    let live = true;
    window.app.objects
      .resolveMany({ addresses: [address] })
      .then((result) => {
        if (live) setRead({ address, title: result.items[address]?.title ?? null });
      })
      .catch(() => {
        if (live) setRead({ address, title: null });
      });
    return () => {
      live = false;
    };
  }, [address]);
  return read?.address === address ? read.title : null;
}

export function MapRoot({
  t,
  address,
  mode,
  active,
  onState,
  onOpen,
  current,
  surface = surfaceId,
  relationsLayout,
  libraryLayout
}: PanelProps & {
  /** The surface the root reports in its full form; only the screens tool names another. */
  surface?: string;
  /** The Grafo's layout engine (the worker by default); only the screens tool settles it another way. */
  relationsLayout?: BranchLayoutFactory;
  /** The whole library's layout engine (the worker by default); only the screens tool settles it. */
  libraryLayout?: LivingLayoutFactory;
}) {
  const { lens, scope, center } = readMapAddress(address);
  const originTopic = scope !== null && parseObjectAddress(scope)?.kind === "topic" ? scope : null;
  const originTitle = useTitle(originTopic);
  const prefix = useId();
  const [shapeState, setShapeState] = useState<PanelLoadState>("loading");
  const [relationsState, setRelationsState] = useState<PanelLoadState>("loading");
  const [branchState, setBranchState] = useState<PanelLoadState>("loading");
  const [atlasState, setAtlasState] = useState<PanelLoadState>("loading");
  const [libraryState, setLibraryState] = useState<PanelLoadState>("loading");
  const compact = mode === "compact";
  const showsTree = lens === "shape" || compact;
  const state: PanelLoadState = showsTree
    ? shapeState
    : lens === "branch"
      ? branchState
      : lens === "atlas"
        ? atlasState
        : lens === "web" || lens === "globe"
          ? libraryState
          : relationsState;
  useEffect(() => {
    onState(state);
  }, [onState, state]);

  // The topic chosen in the Árvore: the Ramo and the Grafo open on it, not on the largest area (F7
  // finding 8). The Árvore's own scope (where the person came from, its "aqui") is kept aside while
  // another lens carries the choice, and comes back with the Árvore.
  const chosenInTree = useRef<string | null>(null);
  const treeScope = useRef<string | null | undefined>(undefined);
  const hearChosenTopic = useCallback((topicId: string | null) => {
    chosenInTree.current = topicId;
  }, []);
  const openLens = useCallback(
    (next: MapLens) => {
      let to = scope;
      if (lens === "shape" && next !== "shape") {
        treeScope.current = scope;
        if (chosenInTree.current !== null)
          to = formatObjectAddress({ kind: "topic", id: chosenInTree.current });
      } else if (next === "shape" && treeScope.current !== undefined) {
        to = treeScope.current;
        treeScope.current = undefined;
      }
      onOpen(
        formatView({
          view: "map",
          lens: next,
          ...(to ? { scope: parseObjectAddress(to)! } : {})
        }),
        { replace: true }
      );
    },
    [onOpen, scope, lens]
  );
  const origin = originTopic
    ? { topicId: parseObjectAddress(originTopic)!.id, title: originTitle }
    : null;
  // The Grafo tab: already on one of its scopes it stays; opened for an object (an address with a
  // scope, or a topic chosen in the Árvore) it is that branch; otherwise the scope used last.
  const openTab = (next: MapLens) => {
    if (next !== "relations") return openLens(next);
    if (isGraphScope(lens)) return openLens(lens);
    const forObject = scope !== null || (lens === "shape" && chosenInTree.current !== null);
    openLens(forObject ? "relations" : storedGraphScope());
  };
  const chooseScope = (next: GraphScope) => {
    storeGraphScope(next);
    if (next !== lens) openLens(next);
  };

  // The Grafo centred on a note from a branch (a right click, "Centrar nesta nota") remembers where
  // it came from: Back (the mouse's button, the shortcut) and Esc go there again, to the branch's
  // picture as it was, which stays mounted beneath (F7, the owner's request of 11-29). A trail that
  // no longer leads to the address on screen (another lens, a scope picked, the Map opened anew) is over.
  const [trail, setTrail] = useState<ReadonlyArray<{ from: string; to: string }>>([]);
  // The steps that lead to the address on screen: a step back leaves the later ones behind, and
  // they are dropped by the next centring.
  const steps = useMemo(
    () => trail.slice(0, trail.findLastIndex((step) => step.to === address) + 1),
    [trail, address]
  );
  const centre = useCallback(
    (noteId: string) => {
      const to = formatView({
        view: "map",
        lens: "relations",
        scope: { kind: "note", id: noteId }
      });
      if (to === address) return;
      setTrail([...steps, { from: address, to }]);
      onOpen(to);
    },
    [address, steps, onOpen]
  );
  const stepBack = useCallback((): boolean => {
    const last = steps.at(-1);
    if (!last) return false;
    onOpen(last.from);
    return true;
  }, [steps, onOpen]);
  const canStepBack = steps.length > 0 && active && !compact;
  useEffect(() => {
    if (!canStepBack) return undefined;
    // Beneath the stack's own Back: a panel in focus goes back first; the root falls through to here.
    return subscribeWindowNavigation((direction) => direction === "back" && stepBack());
  }, [canStepBack, stepBack]);
  useEffect(() => {
    if (!canStepBack) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      // What took Esc first (the dial's choice, a menu, a dialog, the full window) keeps it.
      if (event.key !== "Escape" || event.defaultPrevented || anyLayerOpen()) return;
      if (stepBack()) event.preventDefault();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [canStepBack, stepBack]);
  // The branch the centred note was reached from stays drawn beneath it, hidden, as it was left; so
  // does the whole library, plane or globe, when the note was centred from there.
  const reachedFrom = steps[0] ? readMapAddress(steps[0].from) : null;
  const keepsBranch =
    !center || (reachedFrom?.lens === "relations" && reachedFrom.center === undefined);
  const branchShown = branchScope(center ? (reachedFrom?.scope ?? null) : scope);
  const libraryShown = lens === "web" || lens === "globe";
  const libraryBeneath =
    lens === "relations" &&
    center !== undefined &&
    (reachedFrom?.lens === "web" || reachedFrom?.lens === "globe");
  const libraryMode =
    (libraryShown ? lens : libraryBeneath ? reachedFrom?.lens : null) === "globe"
      ? "globe"
      : "flat";
  const graphTab = isGraphScope(lens);

  return (
    <section
      data-surface={compact ? compactSurfaceId : surface}
      data-state={state}
      aria-label={t("map.title")}
      className={`flex h-full min-h-0 min-w-0 flex-col gap-4 overflow-y-auto overscroll-contain py-5 ${
        // The 240 px previous panel keeps one gutter at every width; the others step in below 1180.
        compact ? "px-4" : "px-6 max-[1179px]:px-4"
      }`}
    >
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h1 className="m-0 font-reading text-2xl font-semibold text-foreground">
          {t("map.title")}
        </h1>
        {compact ? null : (
          <ViewSwitch
            label={t("map.lens.label")}
            value={graphTab ? "relations" : lens}
            idPrefix={prefix}
            // The Grafo first (the owner's request of 2026-12-10), then the mock's order (F6 T216).
            items={[
              { id: "relations", label: t("map.lens.relations") },
              { id: "shape", label: t("map.lens.shape") },
              { id: "branch", label: t("map.lens.branch") },
              { id: "atlas", label: t("map.lens.atlas") }
            ]}
            onChange={openTab}
          />
        )}
        {compact || !graphTab ? null : (
          // The Grafo's views, said as such ("Ver: Um ramo | Todos os ramos | Globo 3D"), right after
          // the tab they belong to.
          <div className="flex items-center gap-2" data-map-graph-scope-row="">
            <span aria-hidden="true" className="text-sm text-secondary-foreground">
              {t("map.lens.scope.label")}
            </span>
            <ToggleGroup
              label={t("map.lens.scope.label")}
              value={lens}
              onValueChange={chooseScope}
              data-map-graph-scope=""
            >
              <ToggleGroupItem value="relations">
                <Waypoints aria-hidden="true" />
                {t("map.lens.scope.relations")}
              </ToggleGroupItem>
              <ToggleGroupItem value="web">
                <Network aria-hidden="true" />
                {t("map.lens.scope.web")}
              </ToggleGroupItem>
              <ToggleGroupItem value="globe">
                <Globe aria-hidden="true" />
                {t("map.lens.scope.globe")}
              </ToggleGroupItem>
            </ToggleGroup>
          </div>
        )}
        {/* The lens's own display control (Árvore: "Gráfico e tabela" / "Só tabela") lands here (T213). */}
        {compact ? null : <div data-map-header-slot="" className="ml-auto flex items-center" />}
      </header>
      {/* The previous panel has no tabs to answer to: a tab panel there would point at nothing. */}
      <div
        {...(compact
          ? {}
          : {
              role: "tabpanel",
              id: panelDomId(prefix, graphTab ? "relations" : lens),
              "aria-labelledby": tabDomId(prefix, graphTab ? "relations" : lens)
            })}
        // The Ramo, the Árvore and the Grafo (both scopes) are bounded by the page: their card, readout
        // and tables scroll inside it (F6 T216 round 3b, OVF, T214; the dial's, FULLW).
        className="flex min-h-0 min-w-0 flex-1 flex-col"
      >
        {showsTree ? (
          <ShapeScreen
            t={t}
            active={active}
            compact={compact}
            currentTopicId={current ? (readTopicId(current) ?? null) : null}
            origin={origin}
            onState={setShapeState}
            onChosenTopic={hearChosenTopic}
            onNavigate={(navigation) => {
              if (navigation.type === "topic")
                onOpen(formatObjectAddress({ kind: "topic", id: navigation.topicId }));
            }}
            onOpenInbox={() => onOpen(formatView({ view: "inbox" }))}
            onBack={() => originTopic && onOpen(originTopic)}
          />
        ) : lens === "branch" ? (
          <RamoLens
            t={t}
            active={active}
            scope={ramoScope(scope)}
            onOpenNote={(noteId) => onOpen(formatObjectAddress({ kind: "note", id: noteId }))}
            onOpenTopic={(topicId) => onOpen(formatObjectAddress({ kind: "topic", id: topicId }))}
            onCenter={(noteId) =>
              onOpen(
                formatView({ view: "map", lens: "relations", scope: { kind: "note", id: noteId } })
              )
            }
            onShowTree={() => openLens("shape")}
            onScopeChange={(next) =>
              onOpen(formatView({ view: "map", lens: "branch", scope: next }), { replace: true })
            }
            onState={setBranchState}
          />
        ) : lens === "atlas" ? (
          <AtlasLens
            t={t}
            active={active}
            onOpenNote={(noteId) => onOpen(formatObjectAddress({ kind: "note", id: noteId }))}
            onOpenTopic={(topicId) => onOpen(formatObjectAddress({ kind: "topic", id: topicId }))}
            onState={setAtlasState}
            currentTopicId={current ? readTopicId(current) : null}
          />
        ) : null}
        {/* The Grafo stays mounted while a note opened from it folds the Map to its compact list,
            and the branch stays mounted while a note is centred on top of it: on the way back it is
            the picture the person left, with its layout, zoom and choice, not a new one drawn
            again (F7, the owner's requests of 11-29). */}
        {lens === "relations" && keepsBranch ? (
          <div
            key="branch"
            hidden={compact || center !== undefined}
            className={
              compact || center !== undefined ? undefined : "flex min-h-0 min-w-0 flex-1 flex-col"
            }
          >
            <RelationsLens
              scope={branchShown}
              t={t}
              active={active}
              onOpenNote={(noteId) => onOpen(formatObjectAddress({ kind: "note", id: noteId }))}
              onCenter={centre}
              onShowTree={() => openLens("shape")}
              onScopeChange={(next) =>
                onOpen(formatView({ view: "map", lens: "relations", scope: next }), {
                  replace: true
                })
              }
              onState={setRelationsState}
              {...(relationsLayout ? { createLayout: relationsLayout } : {})}
            />
          </div>
        ) : null}
        {/* The whole library, plane and globe, is one lens: the switch between them morphs the
            picture, and it stays mounted while a note opened or centred from it is on screen. */}
        {libraryShown || libraryBeneath ? (
          <div
            key="library"
            hidden={compact || !libraryShown}
            className={
              compact || !libraryShown ? undefined : "flex min-h-0 min-w-0 flex-1 flex-col"
            }
          >
            <LibraryGraphLens
              t={t}
              active={active && !compact && libraryShown}
              mode={libraryMode}
              onOpenNote={(noteId) => onOpen(formatObjectAddress({ kind: "note", id: noteId }))}
              onOpenTopic={(topicId) => onOpen(formatObjectAddress({ kind: "topic", id: topicId }))}
              onOpenObject={(objectAddress) => onOpen(objectAddress)}
              onCentreNote={centre}
              {...(libraryLayout ? { createLayout: libraryLayout } : {})}
              onState={setLibraryState}
            />
          </div>
        ) : null}
        {lens === "relations" && center !== undefined ? (
          <div
            key="center"
            hidden={compact}
            className={compact ? undefined : "flex min-h-0 min-w-0 flex-1 flex-col"}
          >
            <RelationsLens
              scope={{ kind: "note", id: center }}
              t={t}
              active={active}
              onOpenNote={(noteId) => onOpen(formatObjectAddress({ kind: "note", id: noteId }))}
              onCenter={centre}
              onShowTree={() => openLens("shape")}
              onScopeChange={(next) =>
                onOpen(formatView({ view: "map", lens: "relations", scope: next }), {
                  replace: true
                })
              }
              onState={setRelationsState}
              {...(relationsLayout ? { createLayout: relationsLayout } : {})}
            />
          </div>
        ) : null}
      </div>
    </section>
  );
}

const readTopicId = (address: string): string | null => {
  const parsed = parseObjectAddress(address);
  return parsed?.kind === "topic" ? parsed.id : null;
};

/** Ramo's scope: a topic (its branch) or a note (its area, the note selected); else none. */
function ramoScope(scope: string | null): RamoScope | null {
  const parsed = scope ? parseObjectAddress(scope) : null;
  if (parsed?.kind === "topic" || parsed?.kind === "note")
    return { kind: parsed.kind, id: parsed.id };
  return null;
}

/** The Grafo's branch: the topic or source of the root's address; any other object picks none. */
function branchScope(scope: string | null): BranchScope | null {
  const parsed = scope ? parseObjectAddress(scope) : null;
  if (parsed?.kind === "topic" || parsed?.kind === "source")
    return { kind: parsed.kind, id: parsed.id };
  return null;
}
