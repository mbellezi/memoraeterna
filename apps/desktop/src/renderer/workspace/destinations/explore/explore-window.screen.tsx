import { useEffect, useReducer, useState, type CSSProperties } from "react";
import { formatObjectAddress } from "@app/domain";

import { historyEntry, id, noteLeaf, nodeSummary } from "../../../components/topics/topic-fixtures";
import { NavigatorHost, navigatorIsEmpty } from "../../NavigatorHost";
import { screenTranslator } from "../../screen-locale";
import { layoutCustomProperties } from "../../shell-model";
import { defaultWorkspace, reduce, type WorkspaceAction, type WorkspaceState } from "../../state";
import type { ScreenModule } from "../../surfaces";
import { useNavigatorTree } from "../../use-shell-data";
import { useViewportWidth } from "../../use-workspace";
import { ExploreNavigator } from "./ExploreNavigator";
import { fixtures as exploreFixtures } from "./explore.screen";

export const surface = "destination-explore-window";

const t = screenTranslator();
const noop = () => undefined;
const hostTree = { status: "loading" as const, retry: noop };

/**
 * Explore with a note open: the tree opens the topic the note is placed in and shows a window of
 * it, the open note, its neighbours and the row that says where the rest is ("Abrir o tópico · mais
 * 14 itens"), under a topic named at length (three whole lines).
 */
const topicId = id(5);
const topic = nodeSummary({
  id: topicId,
  title: "Procedimentos de aprendizagem e reprodução",
  items: 24,
  children: 0,
  directItems: 24,
  position: 5
});
const leafNames = [
  "A prática distribuída supera a prática concentrada na retenção de longo prazo",
  "Testes frequentes consolidam o que a releitura apenas reconhece",
  "O intervalo entre as repetições deve crescer a cada acerto",
  "Dormir depois de aprender protege a memória recém-formada",
  "Explicar em voz alta revela o que ainda não foi entendido",
  "Misturar tipos de problema atrasa o aprendizado e melhora a transferência",
  "Perguntas feitas antes da leitura direcionam a atenção",
  "Resumir de memória é mais eficaz do que sublinhar",
  "Exemplos concretos ancoram ideias abstratas",
  "Errar com retorno imediato fixa a resposta certa"
];
const leaves = leafNames.map((title, index) => noteLeaf(100 + index, { title }));
const openLeaf = leaves[4]!;

const rootTree = {
  generation: 4,
  parent: nodeSummary({ id: id(1), title: null, items: 86, children: 3 }),
  nodes: [
    nodeSummary({
      id: id(3),
      title: "Método da economia na memória",
      items: 6,
      children: 0,
      directItems: 6,
      position: 3
    }),
    nodeSummary({
      id: id(4),
      title: "Desenho experimental da retenção",
      items: 14,
      children: 0,
      directItems: 14,
      position: 4
    }),
    topic
  ],
  items: [],
  moreItems: 0,
  unsorted: 0,
  nextCursor: null
};

const treeFor = ({ parentId }: { parentId?: string | null }) =>
  parentId === topicId
    ? {
        generation: 4,
        parent: topic,
        nodes: [],
        items: leaves,
        moreItems: 14,
        unsorted: 0,
        nextCursor: null
      }
    : rootTree;

export const fixtures: ScreenModule["fixtures"] = {
  // Where the note is placed is read in every state: an empty or failing library places nothing.
  empty: { ...exploreFixtures.empty, "objects.locate": null },
  ...(exploreFixtures.error ? { error: { ...exploreFixtures.error, "objects.locate": null } } : {}),
  success: {
    ...exploreFixtures.success,
    "topics.tree": treeFor,
    "viewHistory.list": [
      historyEntry({
        address: `memora://topic/${topicId}`,
        kind: "topic",
        id: topicId,
        title: topic.title ?? "",
        pinned: true
      })
    ],
    "topics.path": ({ id: wanted }: { id: string }) => ({
      resolvedId: wanted,
      redirectedFrom: null,
      path: [{ id: wanted, title: wanted === topicId ? topic.title : "" }]
    }),
    "objects.locate": () => ({
      object: { kind: "note", id: openLeaf.id, title: openLeaf.title },
      primaryPath: [
        { kind: "topic", id: id(1), title: "" },
        { kind: "topic", id: topicId, title: topic.title },
        { kind: "note", id: openLeaf.id, title: openLeaf.title }
      ],
      alsoIn: [],
      citedBy: [],
      counts: { alsoIn: 0, citedBy: 0, notes: 0, passages: 1, children: 0 }
    })
  }
};

function ExploreWithNoteOpen() {
  const width = useViewportWidth();
  const [workspace, dispatch] = useReducer(
    (state: WorkspaceState, action: WorkspaceAction) => reduce(state, action),
    undefined,
    () =>
      reduce(reduce(defaultWorkspace("2026-11-12"), { type: "go", destination: "explore" }), {
        type: "open",
        address: formatObjectAddress({ kind: "note", id: openLeaf.id }),
        from: -1,
        mode: "push"
      })
  );
  // The surface reports the navigator's own read, as Explore's root does.
  const tree = useNavigatorTree(true);
  // The tree follows the open note a few reads after it loads: the capture waits for the window.
  const [followed, setFollowed] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setFollowed(true), 600);
    return () => clearTimeout(timer);
  }, []);
  const state =
    tree.status === "loading"
      ? "loading"
      : tree.status === "error"
        ? "error"
        : navigatorIsEmpty(tree.value)
          ? "empty"
          : followed
            ? "success"
            : "loading";
  return (
    <div
      data-surface={surface}
      data-state={state}
      className="flex h-full bg-background"
      style={layoutCustomProperties(width) as CSSProperties}
    >
      <NavigatorHost t={t} tree={hostTree}>
        <ExploreNavigator t={t} workspace={workspace} dispatch={dispatch} rootShown={false} />
      </NavigatorHost>
      <div className="min-w-0 flex-1 bg-surface p-8 font-reading text-lg text-foreground">
        {openLeaf.title}
      </div>
    </div>
  );
}

export function render() {
  return <ExploreWithNoteOpen />;
}
