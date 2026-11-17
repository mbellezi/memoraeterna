import { describe, expect, it } from "vitest";

import { defaultTopicTreeConfig } from "./config.js";
import { createTopicTreeEditor } from "./events.js";
import { namingWorld } from "./fixtures/naming-world.js";
import type { WorldNote } from "./fixtures/naming-world.js";
import { uuidOf } from "./fixtures/placement-world.js";
import {
  NamingRejectionStatsSchema,
  addNamingRejectionStats,
  centralItems,
  cleanNameText,
  clipIdea,
  countNamingRejections,
  coveringItems,
  describeRejections,
  emptyNamingRejectionStats,
  internalNamingSample,
  isIdentifierShaped,
  membershipChange,
  membershipDrift,
  membershipSketch,
  membershipSketchSize,
  namingCallTopics,
  namingCandidates,
  namingDescriptionAcceptMax,
  namingDescriptionAcceptMaxChars,
  namingPromptGroups,
  namingRejectionBucketOf,
  namingRejections,
  namingTopicWeight,
  packNamingCalls,
  parseModelJson,
  reaskBucketOf,
  retryCall,
  statesContentLanguage,
  validateNamingOutput
} from "./naming.js";
import type {
  NamingCall,
  NamingMember,
  NamingRejection,
  RejectedName,
  UnaliasedTopic
} from "./naming.js";
import { compareContentKeys, itemKey } from "./ids.js";
import type { ItemKey } from "./ids.js";
import { createTopicTreeState, getTopic, placementRecord, registerItem } from "./state.js";

const config = defaultTopicTreeConfig;
const context = { contentLanguage: "pt-BR", config: config.naming };

const note = (text: string, vector: [number, number, number] = [1, 0, 0]): WorldNote => ({
  text,
  language: "pt-BR",
  vector
});

describe("which topics are named", () => {
  function tree() {
    return namingWorld([
      { id: 1, parent: 0, fields: { nameState: "unnamed" }, notes: [note("A")] },
      {
        id: 2,
        parent: 0,
        fields: { title: "Rascunho", nameState: "provisional", nameSource: "tfidf" },
        notes: [note("B")]
      },
      {
        id: 3,
        parent: 0,
        fields: { title: "Astronomia", nameState: "named", nameSource: "llm" },
        notes: [note("C")]
      },
      {
        id: 4,
        parent: 0,
        fields: { title: "Meu nome", nameState: "named", nameSource: "human", management: "human" },
        notes: [note("D")]
      },
      {
        id: 5,
        parent: 0,
        fields: { nameState: "unnamed", management: "pinned" },
        notes: [note("E")]
      },
      { id: 6, parent: 1, fields: { nameState: "unnamed" }, notes: [note("F")] }
    ]);
  }

  it("names unnamed and provisional AI topics, shallow first", () => {
    const world = tree();
    const found = namingCandidates(world.state, config);
    expect(
      found.map((candidate) => [candidate.topicId, candidate.reason, candidate.depth])
    ).toEqual(
      [
        [world.topic(1), "unnamed", 1],
        [world.topic(2), "provisional", 1],
        [world.topic(6), "unnamed", 2]
      ].sort(
        (a, b) => (a[2] as number) - (b[2] as number) || String(a[0]).localeCompare(String(b[0]))
      )
    );
    // Human-named, human-managed and pinned topics are never candidates, however they are named.
    expect(found.map((candidate) => candidate.topicId)).not.toContain(world.topic(4));
    expect(found.map((candidate) => candidate.topicId)).not.toContain(world.topic(5));
  });

  it("names an LLM-named topic again only once its members drifted far enough", () => {
    const world = tree();
    const named = world.topic(3);
    expect(
      namingCandidates(world.state, config, { drift: () => 0.29 }).map((c) => c.topicId)
    ).not.toContain(named);
    const found = namingCandidates(world.state, config, {
      drift: (id) => (id === named ? config.naming.renameDrift : null)
    });
    expect(found.find((candidate) => candidate.topicId === named)?.reason).toBe("drift");
    // No known drift means no rename.
    expect(namingCandidates(world.state, config).map((c) => c.topicId)).not.toContain(named);
  });

  it("names an LLM-named topic again from scratch when a rename pass finds an older prompt's name", () => {
    const world = tree();
    const named = world.topic(3);
    const stale = (id: string) => id === named;
    const found = namingCandidates(world.state, config, { staleRevision: stale });
    expect(found.find((candidate) => candidate.topicId === named)?.reason).toBe("revision");
    // A drifted topic named by an older prompt is named from scratch, not kept by its drift rule.
    const both = namingCandidates(world.state, config, {
      staleRevision: stale,
      drift: () => 1
    });
    expect(both.find((candidate) => candidate.topicId === named)?.reason).toBe("revision");
    // A human name is never part of a rename pass.
    expect(
      namingCandidates(world.state, config, { staleRevision: () => true }).map((c) => c.topicId)
    ).not.toContain(world.topic(4));
  });

  it("leaves out retired topics and the ones asked to skip", () => {
    const world = namingWorld([
      { id: 1, parent: 0, fields: { nameState: "unnamed" }, notes: [note("A")] },
      { id: 2, parent: 0, fields: { nameState: "unnamed" } },
      { id: 3, parent: 0, fields: { nameState: "unnamed" }, notes: [note("B")] }
    ]);
    const editor = createTopicTreeEditor(world.state, { record: false });
    editor.retireTopic(world.topic(2), null, "2026-10-15T00:00:00.000Z");
    const found = namingCandidates(world.state, config, { skip: new Set([world.topic(3)]) });
    expect(found.map((candidate) => candidate.topicId)).toEqual([world.topic(1)]);
  });

  it("orders by content, not by ID", () => {
    const a = tree();
    const b = namingWorld(
      [
        { id: 1, parent: 0, fields: { nameState: "unnamed" }, notes: [note("A")] },
        { id: 2, parent: 0, fields: { nameState: "unnamed" }, notes: [note("B")] },
        { id: 3, parent: 0, fields: { nameState: "unnamed" }, notes: [note("C")] }
      ],
      7000
    );
    const c = namingWorld(
      [
        { id: 1, parent: 0, fields: { nameState: "unnamed" }, notes: [note("A")] },
        { id: 2, parent: 0, fields: { nameState: "unnamed" }, notes: [note("B")] },
        { id: 3, parent: 0, fields: { nameState: "unnamed" }, notes: [note("C")] }
      ],
      0
    );
    expect(namingCandidates(b.state, config).map((x) => x.orderKey)).toEqual(
      namingCandidates(c.state, config).map((x) => x.orderKey)
    );
    expect(a.state.topics.size).toBeGreaterThan(0);
  });
});

describe("membership drift", () => {
  function world(count: number, from = 0) {
    const notes = Array.from({ length: count }, (_, index) => note(`item ${from + index}`));
    return namingWorld([{ id: 1, parent: 0, notes }]);
  }

  it("is exact while the topic is smaller than the sketch", () => {
    const base = membershipSketch(world(20).state, world(20).topic(1));
    expect(membershipDrift(base, base)).toBe(0);
    // 20 items of which 10 are shared with 20 other items: Jaccard 10 / 30.
    const other = membershipSketch(world(20, 10).state, world(20, 10).topic(1));
    expect(membershipDrift(base, other)).toBeCloseTo(1 - 10 / 30, 12);
    const disjoint = membershipSketch(world(20, 100).state, world(20, 100).topic(1));
    expect(membershipDrift(base, disjoint)).toBe(1);
  });

  it("estimates the drift of a large topic within the sketch's error", () => {
    const a = world(600);
    const b = world(600, 200);
    const then = membershipSketch(a.state, a.topic(1));
    const now = membershipSketch(b.state, b.topic(1));
    expect(then.hashes).toHaveLength(membershipSketchSize);
    expect(then.n).toBe(600);
    // 400 shared of 800 distinct: a drift of 0.5.
    expect(membershipDrift(then, now)).toBeGreaterThan(0.3);
    expect(membershipDrift(then, now)).toBeLessThan(0.7);
    expect(membershipDrift(then, then)).toBe(0);
  });

  it("measures a rebuild's change as a share of the members the topic was named for", () => {
    const of = (count: number, from = 0) => {
      const built = world(count, from);
      return membershipSketch(built.state, built.topic(1));
    };
    // 21 members that gain 7 (O Alienista + The Gift of the Magi): drift 1/4, change 1/3.
    expect(membershipDrift(of(21), of(28))).toBeCloseTo(0.25, 12);
    expect(membershipChange(of(21), of(28))).toBeCloseTo(1 / 3, 12);
    // 11 that gain 9 (A Cartomante + The Tell-Tale Heart): 9/11.
    expect(membershipChange(of(11), of(20))).toBeCloseTo(9 / 11, 12);
    // Losing half, or gaining a tenth.
    expect(membershipChange(of(20), of(10))).toBeCloseTo(0.5, 12);
    expect(membershipChange(of(20), of(22))).toBeCloseTo(0.1, 12);
    expect(membershipChange(of(20), of(20))).toBe(0);
    // Bounded by 1: a topic that tripled, or one replaced entirely.
    expect(membershipChange(of(10), of(30))).toBe(1);
    expect(membershipChange(of(10), of(10, 100))).toBe(1);
    expect(membershipChange({ n: 0, hashes: [] }, { n: 0, hashes: [] })).toBe(0);
    expect(membershipChange({ n: 0, hashes: [] }, of(3))).toBe(1);
    // Large topics: within the sketch's error.
    const change = membershipChange(of(600), of(700));
    expect(change).toBeGreaterThan(0.05);
    expect(change).toBeLessThan(0.35);
  });

  it("treats two empty topics as unchanged and an empty one against a full one as changed", () => {
    expect(membershipDrift({ n: 0, hashes: [] }, { n: 0, hashes: [] })).toBe(0);
    const full = membershipSketch(world(5).state, world(5).topic(1));
    expect(membershipDrift({ n: 0, hashes: [] }, full)).toBe(1);
  });

  it("depends on content hashes, not on IDs", () => {
    const first = namingWorld([{ id: 1, parent: 0, notes: [note("x"), note("y"), note("z")] }]);
    const second = namingWorld(
      [{ id: 1, parent: 0, notes: [note("x"), note("y"), note("z")] }],
      90
    );
    expect(membershipSketch(first.state, first.topic(1))).toEqual(
      membershipSketch(second.state, second.topic(1))
    );
  });
});

describe("central members", () => {
  it("ranks notes by cosine to the centroid, ties by content key, and fills with sources last", () => {
    const world = namingWorld([
      {
        id: 1,
        parent: 0,
        notes: [
          note("near", [1, 0.05, 0]),
          note("nearest", [1, 0, 0]),
          note("far", [0.4, 1, 0]),
          { text: "A source title", language: "pt-BR", vector: [1, 0, 0], kind: "source" }
        ]
      }
    ]);
    const central = centralItems(world.state, world.vectors, world.topic(1), 3);
    // The centroid leans toward the third note, so the slightly tilted note is the central one.
    expect(central.map((item) => world.texts.get(item.key)?.text)).toEqual([
      "near",
      "nearest",
      "far"
    ]);
    expect(central[0]!.cosine).toBeGreaterThan(central[1]!.cosine);
    expect(central[1]!.cosine).toBeGreaterThan(central[2]!.cosine);
    const filled = centralItems(world.state, world.vectors, world.topic(1), 4);
    expect(filled.at(-1)?.kind).toBe("source");
    for (const item of central) expect(item.cosine).toBeGreaterThan(0);
  });

  it("leaves out items with no current vector", () => {
    const world = namingWorld([{ id: 1, parent: 0, notes: [note("a"), note("b")] }]);
    const stranger = itemKey("note", uuidOf(9999));
    registerItem(world.state, {
      key: stranger,
      kind: "note",
      contentHash: "f".repeat(64),
      rootSource: null
    });
    createTopicTreeEditor(world.state, { record: false }).placeItem(
      stranger,
      placementRecord(world.topic(1))
    );
    const central = centralItems(world.state, world.vectors, world.topic(1), 5);
    expect(central.map((item) => item.key)).not.toContain(stranger);
    expect(central).toHaveLength(2);
  });
});

/** `count` notes around `axis` (a 3-d direction), each tilted a little toward one other axis. */
function cluster(name: string, count: number, axis: [number, number, number]): WorldNote[] {
  return Array.from({ length: count }, (_, index) => {
    const tilt = 0.04 * (index + 1);
    const vector: [number, number, number] = [
      axis[0] + (index % 3 === 0 ? tilt : 0),
      axis[1] + (index % 3 === 1 ? tilt : 0),
      axis[2] + (index % 3 === 2 ? tilt : 0)
    ];
    return note(`${name} ${index + 1}`, vector);
  });
}

describe("the covering sample of a leaf", () => {
  const leaf = (idBase = 0) =>
    namingWorld(
      [
        {
          id: 1,
          parent: 0,
          notes: [
            ...cluster("turbina", 12, [1, 0, 0]),
            ...cluster("reciclagem", 5, [0, 1, 0]),
            ...cluster("recorde", 3, [0, 0, 1])
          ]
        }
      ],
      idBase
    );
  const textsOf = (world: ReturnType<typeof leaf>, items: Array<{ key: string }>) =>
    items.map((item) => world.texts.get(item.key as ItemKey)?.text ?? "");

  it("adds members of every part of the leaf to its most central ones", () => {
    const world = leaf();
    const options = { central: 5, total: 8 };
    const sample = coveringItems(world.state, world.vectors, world.topic(1), options);
    expect(sample).toHaveLength(8);
    const texts = textsOf(world, sample);
    // The centre alone shows one subject; the covering sample shows all three.
    const central = textsOf(world, centralItems(world.state, world.vectors, world.topic(1), 8));
    expect(central.every((text) => text.startsWith("turbina"))).toBe(true);
    for (const part of ["turbina", "reciclagem", "recorde"]) {
      expect(
        texts.some((text) => text.startsWith(part)),
        part
      ).toBe(true);
    }
    // The five most central notes are in it, and the prompt order is content-key order.
    for (const text of central.slice(0, 5)) expect(texts).toContain(text);
    expect(sample).toEqual([...sample].sort(compareContentKeys));
  });

  it("gives a group of members a representative before a stray note", () => {
    const world = namingWorld([
      {
        id: 1,
        parent: 0,
        notes: [
          ...cluster("turbina", 10, [1, 0, 0]),
          ...cluster("manutenção", 4, [0, 1, 0]),
          note("Cache, uma instalação artística", [0, 0, 1])
        ]
      }
    ]);
    const sample = coveringItems(world.state, world.vectors, world.topic(1), {
      central: 5,
      total: 6
    });
    const texts = textsOf(world, sample);
    expect(texts.filter((text) => text.startsWith("manutenção"))).toHaveLength(1);
    expect(texts).not.toContain("Cache, uma instalação artística");
  });

  it("is a function of content: the same notes with other IDs give the same sample", () => {
    const options = { central: 4, total: 9 };
    const first = leaf(0);
    const second = leaf(7000);
    const a = coveringItems(first.state, first.vectors, first.topic(1), options);
    const b = coveringItems(second.state, second.vectors, second.topic(1), options);
    expect(textsOf(first, a)).toEqual(textsOf(second, b));
    expect(a.map((item) => item.key)).not.toEqual(b.map((item) => item.key));
    // And the same call twice gives the same sample.
    expect(coveringItems(first.state, first.vectors, first.topic(1), options)).toEqual(a);
  });

  it("shows every member of a small leaf and never more than asked", () => {
    const world = namingWorld([{ id: 1, parent: 0, notes: cluster("sono", 4, [1, 0, 0]) }]);
    const all = coveringItems(world.state, world.vectors, world.topic(1), {
      central: 5,
      total: 12
    });
    expect(all).toHaveLength(4);
    expect(
      coveringItems(world.state, world.vectors, world.topic(1), { central: 1, total: 2 })
    ).toHaveLength(2);
    // A leaf with 12 members and a 12-member sample shows them all.
    const big = leaf();
    expect(
      coveringItems(big.state, big.vectors, big.topic(1), { central: 5, total: 25 })
    ).toHaveLength(20);
  });
});

describe("the naming sample of an internal topic", () => {
  function parent() {
    return namingWorld([
      { id: 1, parent: 0, notes: [note("nota solta", [1, 1, 0])] },
      {
        id: 2,
        parent: 1,
        fields: { title: "Condicionamento clássico", nameState: "named", nameSource: "llm" },
        notes: cluster("clássico", 6, [1, 0, 0])
      },
      {
        id: 3,
        parent: 1,
        fields: { nameState: "unnamed" },
        notes: cluster("plantas", 2, [0, 0, 1])
      },
      {
        id: 4,
        parent: 1,
        fields: { title: "Rascunho › operante", nameState: "provisional", nameSource: "tfidf" },
        notes: cluster("operante", 3, [0, 1, 0])
      }
    ]);
  }

  it("lists every subtopic larger first with its name and size, and spreads the members", () => {
    const world = parent();
    const sample = internalNamingSample(world.state, world.vectors, world.topic(1), {
      total: 5,
      perChild: 3
    });
    expect(sample.subtopics.map((s) => [s.topicId, s.title, s.size])).toEqual([
      [world.topic(2), "Condicionamento clássico", 6],
      // A provisional title is not a name worth showing.
      [world.topic(4), null, 3],
      [world.topic(3), null, 2]
    ]);
    // Unnamed subtopics get a member first; then the largest part gets the most (D'Hondt).
    expect(sample.subtopics.map((s) => s.items.length)).toEqual([3, 1, 1]);
    expect(sample.direct).toHaveLength(0);
    const texts = sample.subtopics.flatMap((s) =>
      s.items.map((item) => world.texts.get(item.key)?.text ?? "")
    );
    expect(texts.filter((text) => text.startsWith("clássico"))).toHaveLength(3);
    // A larger budget reaches the topic's own notes too, and no part passes perChild.
    const wide = internalNamingSample(world.state, world.vectors, world.topic(1), {
      total: 12,
      perChild: 2
    });
    expect(wide.subtopics.map((s) => s.items.length)).toEqual([2, 2, 2]);
    expect(wide.direct.map((item) => world.texts.get(item.key)?.text)).toEqual(["nota solta"]);
    // Titles and sizes only.
    const bare = internalNamingSample(world.state, world.vectors, world.topic(1), {
      total: 12,
      perChild: 0
    });
    expect(bare.subtopics.every((s) => s.items.length === 0)).toBe(true);
    expect(bare.subtopics).toHaveLength(3);
  });

  it("is a function of content: other IDs, the same sample", () => {
    const first = parent();
    const options = { total: 5, perChild: 3 };
    const a = internalNamingSample(first.state, first.vectors, first.topic(1), options);
    const second = namingWorld(
      [
        { id: 1, parent: 0, notes: [note("nota solta", [1, 1, 0])] },
        {
          id: 2,
          parent: 1,
          fields: { title: "Condicionamento clássico", nameState: "named", nameSource: "llm" },
          notes: cluster("clássico", 6, [1, 0, 0])
        },
        {
          id: 3,
          parent: 1,
          fields: { nameState: "unnamed" },
          notes: cluster("plantas", 2, [0, 0, 1])
        },
        {
          id: 4,
          parent: 1,
          fields: { title: "Rascunho › operante", nameState: "provisional", nameSource: "tfidf" },
          notes: cluster("operante", 3, [0, 1, 0])
        }
      ],
      9000
    );
    const b = internalNamingSample(second.state, second.vectors, second.topic(1), options);
    const view = (world: typeof first, sample: typeof a) =>
      sample.subtopics.map((s) => ({
        title: s.title,
        size: s.size,
        notes: s.items.map((item) => world.texts.get(item.key)?.text)
      }));
    expect(view(second, b)).toEqual(view(first, a));
  });
});

function member(title: string): NamingMember {
  return {
    key: itemKey("note", uuidOf(Math.abs(hash(title)) % 100000)),
    kind: "note",
    title,
    idea: `${title} idea`,
    rootSource: null
  };
}
function hash(text: string): number {
  let value = 7;
  for (const char of text) value = (value * 31 + char.charCodeAt(0)) | 0;
  return value;
}
function unaliased(id: number, title: string, currentTitle: string | null = null): UnaliasedTopic {
  return { topicId: uuidOf(id), size: 1, members: [member(title)], currentTitle };
}
function group(
  parent: number,
  parentTitle: string | null,
  topics: UnaliasedTopic[],
  namedSiblings: string[] = []
) {
  return { parentId: uuidOf(parent), parentTitle, namedSiblings, topics };
}

describe("the batches of a naming call", () => {
  it("packs whole groups into calls of at most maxTopics and numbers aliases across a call", () => {
    const groups = [
      group(100, "Mente", [unaliased(1, "a"), unaliased(2, "b"), unaliased(3, "c")]),
      group(101, null, [unaliased(4, "d"), unaliased(5, "e")]),
      group(102, "Mar", [unaliased(6, "f"), unaliased(7, "g"), unaliased(8, "h")])
    ];
    const calls = packNamingCalls(groups, 5);
    expect(calls).toHaveLength(2);
    expect(calls.map((call) => namingCallTopics(call).length)).toEqual([5, 3]);
    expect(namingCallTopics(calls[0]!).map((topic) => topic.alias)).toEqual([
      "T1",
      "T2",
      "T3",
      "T4",
      "T5"
    ]);
    expect(namingCallTopics(calls[1]!).map((topic) => topic.alias)).toEqual(["T1", "T2", "T3"]);
    // A group stays whole within a call when it fits.
    expect(calls[0]!.groups.map((g) => g.topics.length)).toEqual([3, 2]);
  });

  it("splits a group that alone exceeds a call", () => {
    const topics = Array.from({ length: 7 }, (_, index) => unaliased(index + 1, `t${index}`));
    const calls = packNamingCalls([group(100, "Mente", topics)], 3);
    expect(calls.map((call) => namingCallTopics(call).length)).toEqual([3, 3, 1]);
    expect(calls.every((call) => call.groups.every((g) => g.parentTitle === "Mente"))).toBe(true);
  });

  it("shows the model no IDs: the same content with other IDs is the same prompt data", () => {
    const first = packNamingCalls(
      [group(100, "Mente", [unaliased(1, "a", "Antigo"), unaliased(2, "b")], ["Mar"])],
      24
    )[0]!;
    const second = packNamingCalls(
      [
        {
          parentId: uuidOf(555),
          parentTitle: "Mente",
          namedSiblings: ["Mar"],
          topics: [
            { ...unaliased(77, "a", "Antigo"), topicId: uuidOf(77) },
            { ...unaliased(78, "b"), topicId: uuidOf(78) }
          ]
        }
      ],
      24
    )[0]!;
    const shown = JSON.stringify(namingPromptGroups(first));
    expect(shown).toBe(JSON.stringify(namingPromptGroups(second)));
    expect(shown).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}/u);
    expect(JSON.parse(shown)).toEqual([
      {
        parent: "Mente",
        named_siblings: ["Mar"],
        topics: [
          {
            alias: "T1",
            current_title: "Antigo",
            size: 1,
            notes: [{ title: "a", idea: "a idea" }]
          },
          { alias: "T2", size: 1, notes: [{ title: "b", idea: "b idea" }] }
        ]
      }
    ]);
  });

  it("keeps a call within the member budget: 10 covering samples of 12 where 24 topics of 5 were", () => {
    const sampled = (id: number): UnaliasedTopic => ({
      topicId: uuidOf(id),
      size: 30,
      members: Array.from({ length: 12 }, (_, index) => member(`n${id}-${index}`)),
      currentTitle: null
    });
    const topics = Array.from({ length: 25 }, (_, index) => sampled(index + 1));
    const limit = {
      maxTopics: config.naming.maxTopicsPerCall,
      maxMembers: config.naming.maxMembersPerCall
    };
    // The budget is the first prompt's: 24 topics of 5 central members.
    expect(config.naming.maxMembersPerCall).toBe(
      config.naming.maxTopicsPerCall * config.naming.centralMembers
    );
    const calls = packNamingCalls([group(100, "Energia", topics)], limit);
    expect(calls.map((call) => namingCallTopics(call).length)).toEqual([10, 10, 5]);
    for (const call of calls) {
      const shown = namingCallTopics(call).reduce(
        (sum, topic) => sum + namingTopicWeight(topic),
        0
      );
      expect(shown).toBeLessThanOrEqual(config.naming.maxMembersPerCall);
    }
    // A subtopic heading weighs a quarter of a member; a topic larger than a call goes alone.
    const internal: UnaliasedTopic = {
      topicId: uuidOf(90),
      size: 400,
      members: [],
      subtopics: Array.from({ length: 6 }, (_, index) => ({
        title: `Parte ${index}`,
        size: 60,
        members: [member(`p${index}`), member(`q${index}`)]
      })),
      currentTitle: null
    };
    expect(namingTopicWeight(internal)).toBe(14);
    const lone = packNamingCalls([group(100, "Energia", [internal, sampled(91)])], {
      maxTopics: 24,
      maxMembers: 13
    });
    expect(lone.map((call) => namingCallTopics(call).length)).toEqual([1, 1]);
  });

  it("shows an internal topic's subtopics with their sizes and a leaf's size and notes", () => {
    const call = packNamingCalls(
      [
        {
          ...group(100, null, []),
          parentHeldTitle: "Antiga mente",
          topics: [
            {
              topicId: uuidOf(1),
              size: 11,
              members: [],
              subtopics: [
                { title: "Condicionamento clássico", size: 8, members: [member("Pavlov")] },
                { title: null, size: 3, members: [member("Ervilhas")] }
              ],
              childTitles: ["Condicionamento clássico"],
              currentTitle: null
            },
            unaliased(2, "Sono")
          ]
        }
      ],
      24
    )[0]!;
    const shown = namingPromptGroups(call);
    expect(JSON.parse(JSON.stringify(shown))).toEqual([
      {
        // The title the parent holds while this job names it again is shown (SOAK24B repair R5).
        parent: "Antiga mente",
        named_siblings: [],
        topics: [
          {
            alias: "T1",
            size: 11,
            subtopics: [
              {
                title: "Condicionamento clássico",
                size: 8,
                notes: [{ title: "Pavlov", idea: "Pavlov idea" }]
              },
              { title: null, size: 3, notes: [{ title: "Ervilhas", idea: "Ervilhas idea" }] }
            ]
          },
          { alias: "T2", size: 1, notes: [{ title: "Sono", idea: "Sono idea" }] }
        ]
      }
    ]);
  });

  it("shows a held parent title as the parent, and null only with no title (SOAK24B repair R5)", () => {
    const [held, top, shownParent] = packNamingCalls(
      [
        { ...group(100, null, [unaliased(1, "a")]), parentHeldTitle: "Aprendizagem" },
        group(101, null, [unaliased(2, "b")]),
        { ...group(102, "Mente", [unaliased(3, "c")]), parentHeldTitle: null }
      ],
      1
    );
    expect(namingPromptGroups(held!)[0]!.parent).toBe("Aprendizagem");
    // A group under the root or an unnamed parent still shows null, as the template says.
    expect(namingPromptGroups(top!)[0]!.parent).toBeNull();
    expect(namingPromptGroups(shownParent!)[0]!.parent).toBe("Mente");
    // The validator and the repair lines are unchanged: a child repeating the held title is
    // rejected, and its line names the parent as before.
    const rejected = validateNamingOutput({ topics: [item("T1", "APRENDIZAGEM")] }, held!, context);
    expect(rejected.rejected).toMatchObject([{ reason: "same_as_parent", parentHidden: true }]);
    expect(describeRejections(rejected.rejected, held!, "Brazilian Portuguese")).toBe(
      'T1: the title "APRENDIZAGEM" repeats the parent title "Aprendizagem"'
    );
  });

  it("cuts an idea at the limit with an ellipsis and leaves a short one alone", () => {
    expect(clipIdea("  short   text ", 200)).toBe("short text");
    const long = "palavra ".repeat(60);
    const clipped = clipIdea(long, 200);
    expect(Array.from(clipped)).toHaveLength(200);
    expect(clipped.endsWith("…")).toBe(true);
  });
});

function call(): NamingCall {
  return packNamingCalls(
    [
      group(100, "Mente", [unaliased(1, "a"), unaliased(2, "b"), unaliased(3, "c")], ["Memória"]),
      group(101, null, [unaliased(4, "d")], ["Física"])
    ],
    24
  )[0]!;
}
const item = (alias: string, title: string, extra: Record<string, unknown> = {}) => ({
  alias,
  title,
  description: "Uma frase curta sobre o assunto do tópico e das suas notas.",
  aliases: [],
  language: "pt-BR",
  ...extra
});

describe("validating the model's answer", () => {
  it("accepts valid names, keeps the content language and cleans titles and aliases", () => {
    const result = validateNamingOutput(
      {
        topics: [
          item("T1", '  "Atenção seletiva". ', {
            aliases: ["Foco", "foco", "T9", "Atenção seletiva"]
          }),
          item("T2", "Sono e descanso", { language: "pt" }),
          item("T3", "Emoções"),
          item("T4", "Cosmologia", {
            aliases: ["Universo", "Big Bang", "Estrelas", "Galáxias", "Luz", "Tempo"]
          })
        ]
      },
      call(),
      context
    );
    expect(result.rejected).toEqual([]);
    expect(result.accepted.map((name) => [name.alias, name.title])).toEqual([
      ["T1", "Atenção seletiva"],
      ["T2", "Sono e descanso"],
      ["T3", "Emoções"],
      ["T4", "Cosmologia"]
    ]);
    expect(result.accepted[0]!.aliases).toEqual(["Foco"]);
    expect(result.accepted[3]!.aliases).toHaveLength(config.naming.maxAliases);
    // The stored language is the library's content language, whatever code the model wrote.
    expect(result.accepted.every((name) => name.language === "pt-BR")).toBe(true);
  });

  it("rejects a name in another language and asks again, keeping the valid ones", () => {
    const result = validateNamingOutput(
      {
        topics: [
          item("T1", "Selective attention", { language: "en" }),
          item("T2", "Sono e descanso"),
          item("T3", "Emoções"),
          item("T4", "Cosmologia")
        ]
      },
      call(),
      context
    );
    expect(result.rejected).toEqual([
      { topicId: uuidOf(1), alias: "T1", reason: "language_mismatch", title: "Selective attention" }
    ]);
    expect(result.accepted).toHaveLength(3);
    const again = retryCall(call(), result)!;
    expect(namingCallTopics(again).map((topic) => topic.alias)).toEqual(["T1"]);
    // The sibling titles accepted for the same parent are now taken for the retry.
    expect(again.groups[0]!.namedSiblings).toEqual(["Memória", "Sono e descanso", "Emoções"]);
  });

  it("catches a model that states the right language but writes the wrong one", () => {
    const english = validateNamingOutput(
      {
        topics: [
          item("T1", "Selective attention", {
            description:
              "A short sentence about the subject of the topic and its notes, with the many things they say."
          })
        ]
      },
      call(),
      context
    );
    expect(english.rejected.map((r) => r.reason)).toContain("language_heuristic");
    const title = validateNamingOutput({ topics: [item("T1", "Theory of mind")] }, call(), context);
    expect(title.rejected.find((r) => r.alias === "T1")?.reason).toBe("language_heuristic");
    // A loanword or a proper name with no stopword of another language is fine.
    const loan = validateNamingOutput(
      { topics: [item("T1", "Machine learning")] },
      call(),
      context
    );
    expect(loan.accepted.map((name) => name.title)).toContain("Machine learning");
  });

  it("rejects names that repeat the parent or a sibling, accent- and case-insensitively", () => {
    const result = validateNamingOutput(
      {
        topics: [item("T1", "MENTE"), item("T2", "memoria"), item("T3", "Sono"), item("T4", "sono")]
      },
      call(),
      context
    );
    const reasons = Object.fromEntries(result.rejected.map((r) => [r.alias, r.reason]));
    expect(reasons.T1).toBe("same_as_parent");
    expect(reasons.T2).toBe("duplicate_sibling");
    // T3 and T4 have different parents, so the same title is fine for both.
    expect(result.accepted.map((name) => name.alias)).toEqual(["T3", "T4"]);
  });

  it("rejects a name that repeats a subtopic's title or the title a parent named later holds", () => {
    const named = packNamingCalls(
      [
        {
          ...group(100, null, []),
          parentHeldTitle: "Aprendizagem",
          topics: [
            {
              ...unaliased(1, "a"),
              subtopics: [{ title: "Condicionamento clássico", size: 4, members: [member("x")] }],
              childTitles: ["Condicionamento clássico", "Condicionamento operante"]
            },
            unaliased(2, "b"),
            unaliased(3, "c")
          ]
        }
      ],
      24
    )[0]!;
    const result = validateNamingOutput(
      {
        topics: [
          item("T1", "condicionamento OPERANTE"),
          item("T2", "aprendizagem"),
          item("T3", "Condicionamento")
        ]
      },
      named,
      context
    );
    expect(result.rejected.map((r) => [r.alias, r.reason])).toEqual([
      ["T1", "same_as_child"],
      ["T2", "same_as_parent"]
    ]);
    expect(result.accepted.map((name) => name.title)).toEqual(["Condicionamento"]);
    const lines = describeRejections(result.rejected, named, "Brazilian Portuguese").split("\n");
    expect(lines[0]).toContain("repeats the title of one of its subtopics");
    expect(lines[1]).toBe('T2: the title "aprendizagem" repeats the parent title "Aprendizagem"');
    // The repair keeps both constraints.
    const again = retryCall(named, result)!;
    expect(again.groups[0]!.parentHeldTitle).toBe("Aprendizagem");
    expect(namingCallTopics(again)[0]!.childTitles).toContain("Condicionamento operante");
  });

  it("marks a same-as-parent rejection `parentHidden` only when the held title alone matched", () => {
    const held = packNamingCalls(
      [
        {
          ...group(100, null, [unaliased(1, "a"), unaliased(2, "b")]),
          parentHeldTitle: "Aprendizagem"
        }
      ],
      24
    )[0]!;
    const hidden = validateNamingOutput(
      { topics: [item("T1", "aprendizagem"), item("T2", "Sono")] },
      held,
      context
    );
    expect(hidden.rejected).toEqual([
      {
        topicId: uuidOf(1),
        alias: "T1",
        reason: "same_as_parent",
        title: "aprendizagem",
        parentHidden: true
      }
    ]);
    // A parent the prompt showed is no hidden parent, and neither is another kind of rejection.
    const shown = validateNamingOutput(
      { topics: [item("T1", "MENTE"), item("T2", "Selective attention", { language: "en" })] },
      call(),
      context
    );
    expect(shown.rejected.map((r) => [r.alias, r.reason])).toEqual([
      ["T1", "same_as_parent"],
      ["T2", "language_mismatch"],
      ["T3", "missing"],
      ["T4", "missing"]
    ]);
    expect(shown.rejected.some((r) => "parentHidden" in r)).toBe(false);
  });

  it("lets the first of two siblings keep a title both proposed", () => {
    const result = validateNamingOutput(
      { topics: [item("T1", "Sono"), item("T2", "SONO"), item("T3", "Emoções")] },
      call(),
      context
    );
    expect(result.accepted.map((name) => name.alias)).toEqual(["T1", "T3"]);
    expect(result.rejected.map((r) => [r.alias, r.reason])).toEqual([
      ["T2", "duplicate_sibling"],
      ["T4", "missing"]
    ]);
  });

  it("rejects identifier-shaped, generic and malformed answers", () => {
    const result = validateNamingOutput(
      {
        topics: [
          item("T1", "T3"),
          item("T2", "123e4567-e89b-12d3-a456-426614174000"),
          item("T3", "Diversos"),
          { alias: "T4", title: "Fenômenos", language: "pt-BR" }
        ]
      },
      call(),
      context
    );
    const reasons = Object.fromEntries(result.rejected.map((r) => [r.alias, r.reason]));
    expect(reasons).toEqual({
      T1: "title_identifier",
      T2: "title_identifier",
      T3: "title_generic",
      T4: "malformed"
    });
  });

  it("rejects an alias answered twice and one nobody answered, and ignores strangers", () => {
    const result = validateNamingOutput(
      {
        topics: [
          item("T1", "Sono"),
          item("T1", "Descanso"),
          item("T9", "Fora"),
          item("T3", "Emoções")
        ]
      },
      call(),
      context
    );
    const reasons = Object.fromEntries(result.rejected.map((r) => [r.alias, r.reason]));
    expect(reasons).toEqual({ T1: "duplicate_answer", T2: "missing", T4: "missing" });
    expect(result.accepted.map((name) => name.alias)).toEqual(["T3"]);
  });

  it("rejects overlong titles and descriptions and empty descriptions", () => {
    const result = validateNamingOutput(
      {
        topics: [
          item("T1", "x".repeat(config.naming.titleMaxChars + 1)),
          item("T2", "Sono", { description: "y".repeat(namingDescriptionAcceptMaxChars + 1) }),
          item("T3", "Emoções", { description: "  " }),
          item("T4", "Cosmologia")
        ]
      },
      call(),
      context
    );
    const reasons = Object.fromEntries(result.rejected.map((r) => [r.alias, r.reason]));
    expect(reasons).toEqual({
      T1: "title_length",
      T2: "description_length",
      T3: "description_missing"
    });
  });

  it("accepts a description up to 300 characters while the prompt asks for 200 (SOAK24B repair R5)", () => {
    expect(config.naming.descriptionMaxChars).toBe(200);
    expect(namingDescriptionAcceptMaxChars).toBe(300);
    const words = (n: number) =>
      "Reúne as notas sobre o sono e o descanso e o que eles fazem pela memória. "
        .repeat(8)
        .slice(0, n - 1) + ".";
    expect(Array.from(words(250))).toHaveLength(250);
    const answer = (description: string) => ({
      topics: [item("T1", "Sono", { description }), item("T4", "Cosmologia")]
    });
    const reasons = (description: string, extra: Partial<typeof context> = {}) =>
      validateNamingOutput(answer(description), call(), { ...context, ...extra }).rejected.map(
        (r) => [r.alias, r.reason]
      );
    // 201 and 250 were rejected before; 300 is the last accepted, 301 is rejected.
    expect(reasons(words(201))).toEqual([
      ["T2", "missing"],
      ["T3", "missing"]
    ]);
    expect(reasons(words(250))).toEqual(reasons(words(300)));
    expect(reasons(words(301))).toContainEqual(["T1", "description_length"]);
    // A replay of the naming before R5 passes the prompt's bound and gets the old answer.
    expect(reasons(words(201), { descriptionAcceptMaxChars: 200 })).toContainEqual([
      "T1",
      "description_length"
    ]);
    // A configured prompt bound above 300 is accepted up to itself.
    expect(namingDescriptionAcceptMax({ ...config.naming, descriptionMaxChars: 350 })).toBe(350);
    expect(namingDescriptionAcceptMax(config.naming)).toBe(300);
  });

  it("reads a JSON string with a code fence, and treats anything else as malformed", () => {
    const text = `\`\`\`json\n${JSON.stringify({ topics: [item("T1", "Sono")] })}\n\`\`\``;
    expect(validateNamingOutput(text, call(), context).accepted).toHaveLength(1);
    expect(parseModelJson('Here you go: {"topics": []} done')).toEqual({ topics: [] });
    expect(parseModelJson("not json")).toBeNull();
    const broken = validateNamingOutput("{", call(), context);
    expect(broken.accepted).toEqual([]);
    expect(broken.rejected.map((r) => r.reason)).toEqual([
      "malformed",
      "malformed",
      "malformed",
      "malformed"
    ]);
  });

  it("accepts a language name where a code was asked", () => {
    expect(statesContentLanguage("Português", "pt-BR")).toBe(true);
    expect(statesContentLanguage("Portuguese", "pt-BR")).toBe(true);
    expect(statesContentLanguage("pt-PT", "pt-BR")).toBe(true);
    expect(statesContentLanguage("English", "pt-BR")).toBe(false);
    expect(statesContentLanguage("", "pt-BR")).toBe(false);
  });

  it("describes each rejection for the repair prompt, in call order", () => {
    const result = validateNamingOutput(
      { topics: [item("T2", "memoria"), item("T1", "Mente")] },
      call(),
      context
    );
    const lines = describeRejections(result.rejected, call(), "Brazilian Portuguese").split("\n");
    expect(lines[0]).toBe('T1: the title "Mente" repeats the parent title "Mente"');
    expect(lines[1]).toBe('T2: the title "memoria" is already used by a sibling topic');
    expect(lines).toHaveLength(4);
  });

  it("retries nothing when everything was accepted", () => {
    const result = validateNamingOutput(
      {
        topics: [
          item("T1", "Sono"),
          item("T2", "Emoções"),
          item("T3", "Percepção"),
          item("T4", "Cosmologia")
        ]
      },
      call(),
      context
    );
    expect(result.rejected).toEqual([]);
    expect(retryCall(call(), result)).toBeNull();
  });
});

describe("the rejection kinds recorded (R4)", () => {
  const buckets = (bucket: string) =>
    namingRejections.filter((reason) => namingRejectionBucketOf[reason] === bucket).sort();

  it("puts every one of the 15 kinds in exactly one bucket", () => {
    expect(namingRejections).toHaveLength(15);
    expect(Object.keys(namingRejectionBucketOf).sort()).toEqual([...namingRejections].sort());
    expect(buckets("shape")).toEqual(
      [
        "malformed",
        "missing",
        "duplicate_answer",
        "title_empty",
        "title_format",
        "description_missing",
        "language_mismatch"
      ].sort()
    );
    expect(buckets("bounds")).toEqual(["description_length", "title_length"]);
    expect(buckets("quality")).toEqual(
      [
        "same_as_parent",
        "same_as_child",
        "duplicate_sibling",
        "title_generic",
        "title_identifier",
        "language_heuristic"
      ].sort()
    );
  });

  const rejection = (reason: NamingRejection): RejectedName => ({
    topicId: uuidOf(1),
    alias: "T1",
    reason
  });

  it("puts a re-ask in quality only when every rejection is quality, in bounds when none is shape", () => {
    expect(reaskBucketOf([rejection("same_as_parent"), rejection("title_generic")])).toBe(
      "quality"
    );
    expect(reaskBucketOf([rejection("same_as_parent"), rejection("description_length")])).toBe(
      "bounds"
    );
    expect(reaskBucketOf([rejection("title_length")])).toBe("bounds");
    expect(reaskBucketOf([rejection("description_length"), rejection("missing")])).toBe("shape");
    expect(reaskBucketOf([rejection("same_as_child"), rejection("malformed")])).toBe("shape");
    expect(reaskBucketOf([])).toBe("shape");
  });

  it("counts the rejections by kind and adds the stats of two levels", () => {
    expect(
      countNamingRejections([rejection("missing"), rejection("missing"), rejection("title_length")])
    ).toEqual({ missing: 2, title_length: 1 });
    const total = emptyNamingRejectionStats();
    const level = {
      ...emptyNamingRejectionStats(),
      rejectedFirst: { missing: 2 },
      rejectedFinal: { missing: 1 },
      sameAsParentHidden: 1,
      reasksBy: { shape: 1, bounds: 0, quality: 2 },
      reasksWithLaterLevel: 2
    };
    addNamingRejectionStats(total, level);
    addNamingRejectionStats(total, level);
    expect(total).toEqual({
      rejectedFirst: { missing: 4 },
      rejectedFinal: { missing: 2 },
      sameAsParentHidden: 2,
      reasksBy: { shape: 2, bounds: 0, quality: 4 },
      reasksWithLaterLevel: 4
    });
    expect(NamingRejectionStatsSchema.safeParse(total).success).toBe(true);
    expect(
      NamingRejectionStatsSchema.safeParse({ ...total, rejectedFirst: { unknown_kind: 1 } }).success
    ).toBe(false);
  });

  it("leaves the repair prompt's rejection lines unchanged by `parentHidden` (cassette-safe)", () => {
    const asked = call();
    for (const reason of namingRejections) {
      const plain = [{ ...rejection(reason), title: "Sono" }];
      const marked = [{ ...rejection(reason), title: "Sono", parentHidden: true as const }];
      expect(describeRejections(marked, asked, "pt-BR")).toBe(
        describeRejections(plain, asked, "pt-BR")
      );
    }
    expect(
      describeRejections(
        [{ ...rejection("same_as_parent"), title: "Mente", parentHidden: true }],
        asked,
        "pt-BR"
      )
    ).toBe('T1: the title "Mente" repeats the parent title "Mente"');
  });
});

describe("name text helpers", () => {
  it("cleans a title the way a reader would write it", () => {
    expect(cleanNameText("  **Atenção   seletiva**.\n")).toBe("Atenção seletiva");
    expect(cleanNameText("Título: “Sono”")).toBe("Sono");
    expect(cleanNameText("Title: Memory")).toBe("Memory");
  });

  it("recognizes identifiers, aliases and placeholders", () => {
    for (const text of [
      "T12",
      "topic 4",
      "Tópico 7",
      "cluster-3",
      "4f9a1c2e7b",
      "2026-10-15",
      "123e4567-e89b-12d3-a456-426614174000",
      "note:123e4567-e89b-12d3-a456-426614174000"
    ]) {
      expect(isIdentifierShaped(text), text).toBe(true);
    }
    for (const text of ["Atenção seletiva", "COVID-19 e saúde", "Século XX", "Python 3"]) {
      expect(isIdentifierShaped(text), text).toBe(false);
    }
  });

  it("keeps the root and retired nodes out of the tree used by the helpers", () => {
    const state = createTopicTreeState({ dim: 3, rootId: uuidOf(0) });
    expect(namingCandidates(state, config)).toEqual([]);
    expect(getTopic(state, uuidOf(0)).role).toBe("root");
  });
});
