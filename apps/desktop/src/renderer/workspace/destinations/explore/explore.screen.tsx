import { useReducer, type CSSProperties } from "react";

import { historyEntry, id, nodeSummary, noteLeaf } from "../../../components/topics/topic-fixtures";
import { NavigatorHost } from "../../NavigatorHost";
import { screenTranslator } from "../../screen-locale";
import { layoutCustomProperties } from "../../shell-model";
import { defaultWorkspace, reduce, type WorkspaceAction, type WorkspaceState } from "../../state";
import type { ScreenModule } from "../../surfaces";
import { useViewportWidth } from "../../use-workspace";
import { AddSourceContext } from "../../workspace-bridge";
import { ExploreNavigator } from "./ExploreNavigator";
import { Component } from "./ExploreRoot";

export const surface = "destination-explore";

const t = screenTranslator();
const noop = () => undefined;
/** The host's own top-level read: unused here, Explore's navigator is drawn in its place. */
const hostTree = { status: "loading" as const, retry: noop };

const area = (n: number, title: string, items: number, children: number) =>
  nodeSummary({ id: id(n), title, items, children, directItems: 2, position: n });

/**
 * The areas of the test library the live captures read (gate U2, 11-17): three of the six names end
 * in "do esquecimento", so a fit that keeps only the end would draw three rows alike.
 */
const tree = {
  generation: 4,
  // One source is placed in "Replicação": the areas hold 86 items, 85 notes. Five items wait on the
  // root: three current notes (Home's "3 sem lugar"), a source and a note a newer version replaced.
  // Every count Explore prints is notes: 85 in the areas and 3 with no place make the tree's 88.
  parent: nodeSummary({
    id: id(1),
    title: null,
    items: 91,
    noteItems: 88,
    directItems: 5,
    directNoteItems: 3,
    unsorted: 5,
    children: 6
  }),
  nodes: [
    area(2, "Modelagem matemática do esquecimento", 11, 3),
    area(3, "Método da economia na memória", 6, 0),
    area(4, "Dinâmica temporal e serial do esquecimento", 14, 0),
    area(5, "Procedimentos de aprendizagem e reprodução", 17, 0),
    area(6, "Desenho experimental da retenção", 14, 0),
    { ...area(7, "Replicação experimental do esquecimento", 24, 0), noteItems: 23, sourceItems: 1 }
  ],
  items: [],
  moreItems: 0,
  unsorted: 5,
  nextCursor: null
};

/** One branch below the first area: subtopics that also end alike. */
const lifeSciences = {
  generation: 4,
  parent: tree.nodes[0]!,
  nodes: [
    area(20, "Curvas exponenciais do esquecimento", 5, 0),
    area(21, "Leis de potência do esquecimento", 4, 0),
    area(22, "Ajuste de parâmetros", 2, 0)
  ],
  items: [],
  moreItems: 0,
  unsorted: 0,
  nextCursor: null
};

const nodesById = new Map(
  [...tree.nodes, ...lifeSciences.nodes].map((node) => [node.id, node] as const)
);

/** `topics.tree` for a parent: the root's areas, a branch, or a topic with nothing below it. */
const treeFor = ({ parentId }: { parentId?: string | null }) => {
  if (parentId === id(2)) return lifeSciences;
  const node = parentId ? nodesById.get(parentId) : undefined;
  return node ? { ...lifeSciences, parent: node, nodes: [] } : tree;
};

/** `topics.notes`: the root's notes with no place (Explore's root lists them); none elsewhere. */
const notesFor = ({ id: topicId }: { id: string }) =>
  topicId === id(1)
    ? {
        items: [
          noteLeaf(1, { title: "O método da economia mede o reaprendizado, não a lembrança" }),
          noteLeaf(2, { title: "Sílabas sem sentido evitam associações prévias" }),
          noteLeaf(3, { title: "O intervalo entre sessões muda a retenção medida" })
        ],
        nextCursor: null
      }
    : { items: [], nextCursor: null };

/** `topics.path`: a topic at the top level or one below the first area. */
const pathFor = ({ id: topicId }: { id: string }) => {
  const node = nodesById.get(topicId);
  if (!node) return null;
  const below = lifeSciences.nodes.some((child) => child.id === topicId);
  return {
    resolvedId: topicId,
    redirectedFrom: null,
    path: [
      ...(below ? [{ id: id(2), title: tree.nodes[0]!.title }] : []),
      { id: topicId, title: node.title }
    ]
  };
};

/** The view history: the first area pinned, and a note opened last. */
const history = [
  historyEntry({
    address: `memora://topic/${id(2)}`,
    kind: "topic",
    id: id(2),
    title: "Modelagem matemática do esquecimento",
    pinned: true
  }),
  historyEntry({
    address: `memora://note/${id(30)}`,
    kind: "note",
    id: id(30),
    title: "A curva do esquecimento de Ebbinghaus foi replicada com resultados semelhantes",
    parentAddress: `memora://source/${id(31)}`
  })
];

const status = {
  phase: "active" as const,
  counts: { items: 86, placed: 81, pending: 0, needsGate: 0 }
};

export const fixtures: ScreenModule["fixtures"] = {
  success: {
    "topics.tree": treeFor,
    "topics.notes": notesFor,
    "topics.path": pathFor,
    "topics.status": status,
    "viewHistory.list": history
  },
  // An empty library: no topic and no item. The engine, with no tree, says it waits for embeddings
  // (as it does on a fresh profile); the navigator must not repeat that as notes being prepared.
  empty: {
    "topics.tree": null,
    "topics.notes": { items: [], nextCursor: null },
    "topics.path": null,
    "topics.status": {
      phase: "active",
      blocked: "waiting_for_embeddings",
      counts: { items: 0, placed: 0, pending: 0, needsGate: 0 }
    },
    "viewHistory.list": []
  },
  // One failing read: the tree. Pinned and Recents still load, as the sentence says.
  error: {
    "topics.status": status,
    "viewHistory.list": history
  }
};

/**
 * Explore as the shell draws it with nothing open: its navigator and the root beside it. No row is
 * the open one, because no panel is; every area shows its name on up to two lines in the tree.
 */
function Explore() {
  const width = useViewportWidth();
  const [workspace, dispatch] = useReducer(
    (state: WorkspaceState, action: WorkspaceAction) => reduce(state, action),
    undefined,
    () => reduce(defaultWorkspace("2026-11-12"), { type: "go", destination: "explore" })
  );
  return (
    <AddSourceContext.Provider value={noop}>
      <div
        className="flex h-full bg-background"
        style={layoutCustomProperties(width) as CSSProperties}
      >
        {/* The shell's own column, so the names get the width they get live (gate U2). */}
        <NavigatorHost t={t} tree={hostTree}>
          <ExploreNavigator t={t} workspace={workspace} dispatch={dispatch} rootShown />
        </NavigatorHost>
        <div className="min-w-0 flex-1">
          <Component
            t={t}
            address="memora://explore"
            mode="full"
            active
            onState={noop}
            onPlace={noop}
            onOpen={noop}
          />
        </div>
      </div>
    </AddSourceContext.Provider>
  );
}

export function render() {
  return <Explore />;
}
