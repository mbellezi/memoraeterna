import { describe, expect, it } from "vitest";

import { formatObjectAddress, inboxKinds } from "@app/domain";

import {
  formatView,
  parseAddress,
  parseViewAddress,
  routeLimits,
  settingsSectionIds,
  type ViewAddress
} from "./route";

const id = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const topic = "11111111-2222-4333-8444-555555555555";

describe("parseAddress", () => {
  it("reads object addresses through the domain parser", () => {
    expect(parseAddress(`memora://note/${id}`)).toEqual({ object: { kind: "note", id } });
    expect(parseAddress(`memora://source/${id}#relation=${topic}`)).toEqual({
      object: { kind: "source", id, anchor: { relation: topic } }
    });
    // The legacy Obsidian spellings are external links, not workspace addresses.
    expect(parseAddress(`memora://open/source/${id}`)).toBeNull();
  });

  it("reads every view address form", () => {
    const cases: [string, ViewAddress][] = [
      ["memora://home", { view: "home" }],
      ["memora://explore", { view: "explore" }],
      ["memora://library", { view: "library" }],
      ["memora://library?tab=questions", { view: "library", tab: "questions" }],
      ["memora://library?status=needsYou", { view: "library", query: { status: "needsYou" } }],
      ["memora://library?status=storedOnly", { view: "library", query: { status: "storedOnly" } }],
      [
        `memora://library?q=caf%C3%A9%20au%20lait&sort=added&dir=desc&status=ready&topic=${topic.toUpperCase()}`,
        {
          view: "library",
          query: { text: "café au lait", sort: "added", dir: "desc", status: "ready", topic }
        }
      ],
      // The sources with no place: the one `topic` value that is not a topic ID (ND4).
      ["memora://library?topic=none", { view: "library", query: { topic: "none" } }],
      [
        "memora://library?status=ready&topic=none",
        { view: "library", query: { status: "ready", topic: "none" } }
      ],
      ["memora://inbox", { view: "inbox" }],
      [`memora://inbox?kind=${inboxKinds[0]}`, { view: "inbox", kind: inboxKinds[0] }],
      ["memora://map/relations", { view: "map", lens: "relations" }],
      // Ramo (F6 T216): a topic's branch, and a note's (its area, the note selected).
      ["memora://map/branch", { view: "map", lens: "branch" }],
      [
        `memora://map/branch?scope=${encodeURIComponent(`memora://topic/${topic}`)}`,
        { view: "map", lens: "branch", scope: { kind: "topic", id: topic } }
      ],
      [
        `memora://map/branch?scope=${encodeURIComponent(`memora://note/${id}`)}`,
        { view: "map", lens: "branch", scope: { kind: "note", id } }
      ],
      [
        `memora://map/shape?scope=${encodeURIComponent(`memora://topic/${topic}`)}`,
        { view: "map", lens: "shape", scope: { kind: "topic", id: topic } }
      ],
      // The Grafo's whole-library scopes (F7): the plane and the globe, a branch kept for the way back.
      ["memora://map/web", { view: "map", lens: "web" }],
      ["memora://map/globe", { view: "map", lens: "globe" }],
      [
        `memora://map/web?scope=${encodeURIComponent(`memora://topic/${topic}`)}`,
        { view: "map", lens: "web", scope: { kind: "topic", id: topic } }
      ],
      ["memora://settings", { view: "settings" }],
      ["memora://settings/privacy", { view: "settings", section: "privacy" }],
      [
        "memora://settings/ai#ai.route.embed",
        { view: "settings", section: "ai", setting: "ai.route.embed" }
      ],
      ["memora://search?q=a%26b%3Dc%23d", { view: "search", query: "a&b=c#d" }],
      // The kinds come back in the domain order, whatever order they were written in.
      [
        "memora://search?kinds=entity%2Csource&q=pH",
        { view: "search", query: "pH", kinds: ["source", "entity"] }
      ],
      ["memora://ask", { view: "ask" }],
      [
        `memora://ask?scope=${encodeURIComponent(`memora://source/${id}`)}&q=Why%3F`,
        { view: "ask", question: "Why?", scope: { kind: "source", id } }
      ],
      ["memora://ask?draft=Lactobacillus", { view: "ask", draft: "Lactobacillus" }],
      ["memora://import", { view: "import" }],
      [`memora://import?source=${id}`, { view: "import", sourceId: id }],
      ["memora://import?kind=PersonalNote", { view: "import", kind: "PersonalNote" }],
      ["memora://import?kind=WebArticle", { view: "import", kind: "WebArticle" }],
      // A new part of a container (T239, D47).
      [`memora://import?parent=${id}`, { view: "import", parentId: id }],
      [`memora://import?parent=${id.toUpperCase()}`, { view: "import", parentId: id }],
      // A planned row's "Escrever": the composer on that plan row (T240).
      [`memora://import?parent=${id}&slot=7`, { view: "import", parentId: id, slot: 7 }],
      [`memora://import?slot=0&parent=${id}`, { view: "import", parentId: id, slot: 0 }],
      // F7: a kept manual draft continued, by its uuid or T236's one key.
      [`memora://import?draft=${id}`, { view: "import", draft: id }],
      [`memora://import?draft=${id.toUpperCase()}`, { view: "import", draft: id }],
      ["memora://import?draft=none", { view: "import", draft: "none" }]
    ];
    for (const [raw, view] of cases) expect(parseAddress(raw), raw).toEqual({ view });
  });

  it("rejects malformed, unknown and repeated parts", () => {
    const rejected = [
      "",
      "memora://",
      "memora://nowhere",
      "MEMORA://home",
      "memora://home/",
      "memora://home?x=1",
      "memora://home#x",
      "memora://explore/topics",
      "memora://library?tab=notes",
      "memora://library?tab=sources&tab=questions",
      "memora://library?q=",
      "memora://library?q",
      "memora://library?sort=size",
      "memora://library?dir=up",
      "memora://library?status=lost",
      "memora://library?topic=not-a-uuid",
      "memora://import?draft=nope",
      `memora://import?draft=${id}&kind=Book`,
      `memora://import?parent=${id}&draft=${id}`,
      "memora://library?topic=nobody",
      "memora://library?topic=NONE",
      "memora://library?topic=none&topic=none",
      "memora://library?unknown=1",
      "memora://library?q=%E0%A4%A",
      "memora://inbox?kind=nothing",
      "memora://map",
      "memora://map/terrain",
      "memora://map/relations/extra",
      "memora://map/branch/extra",
      "memora://map/ramo",
      "memora://map/globe/extra",
      "memora://map/sphere",
      `memora://map/relations?scope=memora://topic/${topic}#passage=${id}`,
      `memora://map/relations?scope=${encodeURIComponent(`memora://topic/${topic}#passage=${id}`)}`,
      "memora://map/relations?scope=memora%3A%2F%2Fwiki%2Fx",
      "memora://settings/",
      "memora://settings/billing",
      "memora://settings#theme",
      "memora://settings/ai#",
      "memora://settings/ai#bad id",
      "memora://settings/ai?x=1",
      "memora://search",
      "memora://search?q=",
      "memora://search?q=a&kinds=",
      "memora://search?q=a&kinds=topic%2Ctopic",
      "memora://search?q=a&kinds=relation",
      `memora://search?q=${"a".repeat(routeLimits.maxTextLength + 1)}`,
      "memora://ask?q=a&q=b",
      "memora://ask?q=a&draft=b",
      "memora://ask?draft=a&draft=b",
      "memora://ask?draft=",
      `memora://ask?draft=${"a".repeat(routeLimits.maxTextLength + 1)}`,
      "memora://ask?scope=memora%3A%2F%2Fsource%2Fnope",
      "memora://import?source=nope",
      `memora://import/${id}`,
      // An edit keeps its source's kind: `source` and `kind` never come together (spec 3.13).
      `memora://import?source=${id}&kind=PersonalNote`,
      `memora://import?kind=Book&source=${id}`,
      // A kind that needs a parent is written from its book or paper, never from the address.
      "memora://import?kind=BookChapter",
      "memora://import?kind=DocumentSection",
      "memora://import?kind=Note",
      "memora://import?kind=PersonalNote&kind=Book",
      // A part's kind follows its container: `parent` comes with neither `source` nor `kind`.
      `memora://import?parent=${id}&source=${id}`,
      `memora://import?source=${id}&parent=${id}`,
      `memora://import?parent=${id}&kind=PersonalNote`,
      `memora://import?kind=BookChapter&parent=${id}`,
      `memora://import?parent=${id}&parent=${id}`,
      "memora://import?parent=nope",
      "memora://import?parent="
    ];
    for (const raw of rejected) expect(parseAddress(raw), raw).toBeNull();
    expect(
      parseAddress(`memora://search?q=${"a".repeat(routeLimits.maxAddressLength)}`)
    ).toBeNull();
  });

  it("separates views from objects", () => {
    expect(parseViewAddress("memora://home")).toEqual({ view: "home" });
    expect(parseViewAddress(`memora://topic/${topic}`)).toBeNull();
    expect(parseViewAddress("memora://nowhere")).toBeNull();
  });
});

describe("formatView", () => {
  const views: ViewAddress[] = [
    { view: "home" },
    { view: "explore" },
    { view: "library" },
    { view: "library", tab: "sources" },
    { view: "library", query: { topic: "none" } },
    { view: "library", query: { status: "needsYou", topic: "none" } },
    {
      view: "library",
      tab: "questions",
      query: { text: "100% & more?", sort: "title", dir: "asc", status: "failed", topic }
    },
    { view: "inbox" },
    ...inboxKinds.map((kind) => ({ view: "inbox", kind }) as ViewAddress),
    { view: "map", lens: "relations" },
    { view: "map", lens: "relations", scope: { kind: "source", id } },
    // The Grafo centred on one note (F6 T212).
    { view: "map", lens: "relations", scope: { kind: "note", id } },
    { view: "map", lens: "shape", scope: { kind: "topic", id: topic } },
    // Ramo (F6 T216).
    { view: "map", lens: "branch" },
    { view: "map", lens: "branch", scope: { kind: "topic", id: topic } },
    { view: "map", lens: "branch", scope: { kind: "note", id } },
    // The Grafo's whole-library scopes (F7).
    { view: "map", lens: "web" },
    { view: "map", lens: "globe" },
    { view: "map", lens: "globe", scope: { kind: "note", id } },
    { view: "settings" },
    ...settingsSectionIds.map((section) => ({ view: "settings", section }) as ViewAddress),
    { view: "settings", section: "advanced", setting: "graphWheelZoomSensitivity" },
    { view: "search", query: "naïve #tags & ?marks" },
    { view: "search", query: "pH", kinds: ["note", "topic"] },
    { view: "ask" },
    { view: "ask", question: "What changed?\nAnd why?" },
    { view: "ask", question: "Scoped", scope: { kind: "topic", id: topic } },
    { view: "ask", draft: "Lactobacillus", scope: { kind: "topic", id: topic } },
    { view: "import" },
    { view: "import", sourceId: id },
    { view: "import", kind: "PersonalNote" },
    { view: "import", kind: "Video" },
    { view: "import", parentId: id },
    { view: "import", parentId: id, slot: 11 }
  ];

  it("round-trips every view", () => {
    for (const view of views) {
      const text = formatView(view);
      expect(parseAddress(text), text).toEqual({ view });
      expect(formatView(parseViewAddress(text)!)).toBe(text);
    }
  });

  it("writes keys in canonical order whatever order they were read in", () => {
    const scope = encodeURIComponent(`memora://source/${id}`);
    const view = parseViewAddress(`memora://ask?scope=${scope}&q=x`)!;
    expect(formatView(view)).toBe(`memora://ask?q=x&scope=${scope}`);
    expect(formatView({ view: "map", lens: "shape", scope: { kind: "topic", id: topic } })).toBe(
      `memora://map/shape?scope=${encodeURIComponent(formatObjectAddress({ kind: "topic", id: topic }))}`
    );
    expect(formatView({ view: "import", sourceId: id.toUpperCase() })).toBe(
      `memora://import?source=${id}`
    );
  });

  it("refuses to write a view the parser would reject", () => {
    expect(() => formatView({ view: "search", query: "" })).toThrow(TypeError);
    expect(() => formatView({ view: "import", sourceId: "nope" })).toThrow(TypeError);
    expect(() => formatView({ view: "import", sourceId: id, kind: "PersonalNote" })).toThrow(
      TypeError
    );
    expect(() => formatView({ view: "import", kind: "BookChapter" })).toThrow(TypeError);
    expect(() => formatView({ view: "import", parentId: id, sourceId: id })).toThrow(TypeError);
    expect(() => formatView({ view: "import", parentId: id, kind: "PersonalNote" })).toThrow(
      TypeError
    );
    expect(() => formatView({ view: "import", parentId: "nope" })).toThrow(TypeError);
    expect(() => formatView({ view: "import", parentId: id, slot: -1 })).toThrow(TypeError);
    expect(() => formatView({ view: "import", parentId: id, slot: 1.5 })).toThrow(TypeError);
    expect(() => formatView({ view: "import", parentId: id, slot: 1000 })).toThrow(TypeError);
    for (const raw of [
      "memora://import?slot=3",
      `memora://import?parent=${id}&slot=03`,
      `memora://import?parent=${id}&slot=-1`,
      `memora://import?parent=${id}&slot=x`,
      `memora://import?source=${id}&slot=1`
    ])
      expect(parseAddress(raw), raw).toBeNull();
    expect(() => formatView({ view: "settings", section: "ai", setting: "has space" })).toThrow(
      TypeError
    );
    expect(() =>
      formatView({ view: "ask", question: "a".repeat(routeLimits.maxTextLength + 1) })
    ).toThrow(TypeError);
    // Words that are asked at once and words that only fill the field never come together.
    expect(() => formatView({ view: "ask", question: "a", draft: "b" })).toThrow(TypeError);
    expect(() =>
      formatView({ view: "ask", draft: "a".repeat(routeLimits.maxTextLength + 1) })
    ).toThrow(TypeError);
  });
});
