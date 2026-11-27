import { afterEach, describe, expect, it, vi } from "vitest";
import { createTranslator } from "@app/i18n";

import type { TopicsHues } from "../../../shared/ipc-topics-hues";
import { buildArvTree } from "../../workspace/destinations/map/shape/map-icicle";
import { sampleShape } from "../../workspace/destinations/map/shape/shape-fixtures";
import { arvGroupHues } from "../../workspace/destinations/map/shape/shape-model";
import { buildBranchModel } from "../../workspace/destinations/map/relations/branch-model";
import { sampleBranch } from "../../workspace/destinations/map/relations/branch-fixtures";
import { graphTopicTokenName } from "./graph-tokens";
import { topicHueIndices, topicHueToken, topicHueTokenById } from "./topic-hue";
import { TopicHueStore, topicHueStore, type TopicHuesApi } from "./topic-hue-store";

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

function fakeApi(answers: TopicsHues[]) {
  const listeners: Array<() => void> = [];
  const hues = vi.fn(() => Promise.resolve(answers.shift() ?? []));
  const api: TopicHuesApi = {
    topics: { hues },
    onAppEvent: (_type, listener) => {
      listeners.push(listener);
      return () => listeners.splice(listeners.indexOf(listener), 1);
    }
  };
  return { api, hues, listeners, fire: () => listeners.forEach((listener) => listener()) };
}

afterEach(() => topicHueStore().set([]));

describe("TopicHueStore", () => {
  it("reads once when first held, answers by id, and never reads again while idle", async () => {
    const { api, hues } = fakeApi([[{ topicId: id(1), hue: 4 }]]);
    const store = new TopicHueStore(() => api);
    const releaseA = store.retain();
    const releaseB = store.retain();
    await flush();
    expect(hues).toHaveBeenCalledTimes(1);
    expect(store.map().get(id(1))).toBe(4);
    expect(topicHueTokenById(id(1), store.map())).toBe(graphTopicTokenName(4));
    expect(topicHueTokenById(id(2), store.map())).toBeNull();
    await flush();
    expect(hues).toHaveBeenCalledTimes(1);
    releaseA();
    releaseB();
  });

  it("reads again on tree.changed, and stops following when the last holder lets go", async () => {
    const { api, hues, listeners, fire } = fakeApi([
      [{ topicId: id(1), hue: 0 }],
      [
        { topicId: id(1), hue: 0 },
        { topicId: id(2), hue: 1 }
      ]
    ]);
    const store = new TopicHueStore(() => api);
    const seen = vi.fn();
    store.subscribe(seen);
    const release = store.retain();
    await flush();
    const version = store.getVersion();
    fire();
    await flush();
    expect(hues).toHaveBeenCalledTimes(2);
    expect(store.map().get(id(2))).toBe(1);
    expect(store.getVersion()).toBeGreaterThan(version);
    expect(seen).toHaveBeenCalledTimes(2);
    release();
    expect(listeners).toHaveLength(0);
    // The last map stays for the next lens.
    expect(store.map().get(id(1))).toBe(0);
  });

  it("falls back to the local rank while the map is empty, and to the map once it is read", () => {
    const topics = [
      { id: id(1), parentId: "p", title: "B" },
      { id: id(2), parentId: "p", title: "A" }
    ];
    expect(topicHueToken(topics, id(2))).toBe(graphTopicTokenName(0));
    topicHueStore().set([
      { topicId: id(1), hue: 3 },
      { topicId: id(2), hue: 5 }
    ]);
    expect(topicHueToken(topics, id(2))).toBe(graphTopicTokenName(5));
    expect(topicHueIndices(topics).get(id(1))).toBe(3);
    // A retired topic still gets none.
    expect(topicHueIndices([{ ...topics[0]!, retired: true }]).size).toBe(0);
  });
});

describe("one topic, one hue across lenses (finding 1)", () => {
  it("gives a topic the same token in the Árvore, the Grafo's branch scope and the side panel", () => {
    const shape = sampleShape();
    const t = createTranslator("pt-BR");
    // A hue map unlike any title rank: the lenses must take it, not rank their own rows.
    const map = shape.nodes
      .filter((node) => node.parentId !== null)
      .map((node, index) => ({ topicId: node.id, hue: (index * 5 + 1) % 6 }));
    topicHueStore().set(map);
    const hueOf = new Map(map.map((row) => [row.topicId, graphTopicTokenName(row.hue)]));

    // The Árvore: every block and strip in its own topic's hue.
    const tree = buildArvTree(shape.nodes, (node) => node.title ?? "")!;
    const arvore = arvGroupHues(tree, shape.nodes);

    // The side panel's topic block: the dot from the same lookup.
    const panel = topicHueIndices(shape.nodes);

    // The Grafo, scoped on an area with sub-topics: its own notes and each child's.
    const area = shape.nodes.find(
      (node) =>
        node.parentId !== null &&
        shape.nodes.filter((child) => child.parentId === node.id).length >= 2
    )!;
    const children = shape.nodes.filter((node) => node.parentId === area.id);
    const scopeTopics = [area, ...children];
    const base = sampleBranch();
    const answer = {
      ...base,
      topics: scopeTopics.map((node) => ({
        id: node.id,
        title: node.title ?? "Sem nome",
        colourIndex: 0,
        parentId: node.parentId,
        noteCount: 1
      })),
      nodes: base.nodes.map((node, index) => ({
        ...node,
        topicId: scopeTopics[index % scopeTopics.length]!.id
      }))
    };
    const model = buildBranchModel(answer, {
      scope: { kind: "topic", id: area.id },
      colourDepth: 1,
      t
    });

    for (const node of scopeTopics) {
      const token = hueOf.get(node.id)!;
      expect(arvore.get(`topic:${node.id}`)).toBe(token);
      expect(graphTopicTokenName(panel.get(node.id)!)).toBe(token);
      const group = model.groups.find((entry) => entry.id === node.id);
      expect(group, node.title ?? node.id).toBeDefined();
      expect(graphTopicTokenName(group!.colourIndex!)).toBe(token);
    }
  });
});
