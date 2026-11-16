import {
  grammarSchemaForContract,
  grammarSchemaMaxCharacters,
  outputSchemaForContract,
  promptDefinition,
  toGrammarJsonSchema
} from "@app/domain";
import { defaultTopicTreeConfig, packNamingCalls } from "@app/domain/topic-tree";
import type { NamingCall, NamingMember, UnaliasedTopic } from "@app/domain/topic-tree";
import { describe, expect, it } from "vitest";

import { renderPrompt } from "../prompt-runtime.js";
import {
  TopicAreasOutputSchema,
  buildTopicAreasPrompt,
  buildTopicAreasRepairPrompt,
  buildTopicNamePrompt,
  buildTopicNameRepairPrompt,
  parseTopicAreasOutput,
  topicAreasCallContract,
  topicAreasOutputContract,
  topicGateInstruction,
  topicNamePromptVersion
} from "./topic-prompts.js";
import {
  buildTopicOverviewPatchPrompt,
  buildTopicOverviewPrompt,
  buildTopicOverviewRepairPrompt,
  parseTopicOverviewOutput,
  topicOverviewPatchOutputContract,
  topicOverviewSupportInstruction
} from "./topic-prompts.js";

const uuid = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const config = defaultTopicTreeConfig.naming;
const input = { contentLanguage: "pt-BR", config };

function member(title: string, idea: string | null = `${title}: ideia`): NamingMember {
  return { key: `note:${uuid(title.length)}`, kind: "note", title, idea, rootSource: null };
}
function topic(id: number, title: string, currentTitle: string | null = null): UnaliasedTopic {
  return { topicId: uuid(id), size: 9, members: [member(title)], currentTitle };
}
function call(base: number): NamingCall {
  return packNamingCalls(
    [
      {
        parentId: uuid(base + 100),
        parentTitle: "Aprendizagem",
        namedSiblings: ["Prática espaçada"],
        topics: [topic(base + 1, "Recuperação com feedback"), topic(base + 2, "Atenção seletiva")]
      },
      {
        parentId: uuid(base + 101),
        parentTitle: null,
        parentHeldTitle: "Ciências da Terra",
        namedSiblings: [],
        topics: [
          topic(base + 3, "Marés e correntes", "Oceanografia"),
          {
            topicId: uuid(base + 4),
            size: 40,
            members: [],
            subtopics: [
              { title: "Vulcões", size: 25, members: [member("Erupções explosivas")] },
              { title: null, size: 15, members: [member("Placas tectônicas")] }
            ],
            childTitles: ["Vulcões"],
            currentTitle: null
          }
        ]
      }
    ],
    { maxTopics: config.maxTopicsPerCall, maxMembers: config.maxMembersPerCall }
  )[0]!;
}

describe("the topic naming prompt", () => {
  it("renders the content language, the limits from configuration and the groups", () => {
    const text = buildTopicNamePrompt(call(0), input);
    expect(text).toContain("Brazilian Portuguese");
    expect(text).toContain(`at most ${config.titleMaxChars} characters`);
    expect(text).toContain(`at most ${config.descriptionMaxChars} characters`);
    expect(text).toContain(`up to ${config.maxAliases} other names`);
    expect(text).toContain('"parent":"Aprendizagem"');
    expect(text).toContain('"named_siblings":["Prática espaçada"]');
    expect(text).toContain('"alias":"T1","size":9,"notes"');
    expect(text).toContain('"alias":"T3","current_title":"Oceanografia","size":9');
    expect(text).toContain('"parent":null');
    expect(text).toContain(
      '"title":"Recuperação com feedback","idea":"Recuperação com feedback: ideia"'
    );
    // An internal topic shows its subtopics, larger first, with their sizes and a few notes.
    expect(text).toContain(
      '{"alias":"T4","size":40,"subtopics":[{"title":"Vulcões","size":25,"notes":[{"title":"Erupções explosivas"'
    );
    expect(text).toContain('{"title":null,"size":15,"notes":[{"title":"Placas tectônicas"');
    // The title of a parent named after its children is held back from the prompt.
    expect(text).not.toContain("Ciências da Terra");
    // The output contract is part of the prompt and names every field.
    for (const field of ["alias", "title", "description", "aliases", "language"]) {
      expect(text).toContain(`"${field}"`);
    }
    expect(text).not.toMatch(/%[a-z_]+%/u);
  });

  it("is a function of content: other IDs, same prompt", () => {
    expect(buildTopicNamePrompt(call(0), input)).toBe(buildTopicNamePrompt(call(5000), input));
    expect(buildTopicNamePrompt(call(0), input)).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/u);
  });

  it("asks for a name that covers the whole topic (revision 2)", () => {
    const text = buildTopicNamePrompt(call(0), input);
    expect(text).toContain("a sample of its notes chosen to span all of it, not only its centre");
    expect(text).toContain(
      "the most specific subject that covers every note and every subtopic shown"
    );
    expect(text).toContain("after one of its subtopics or after its largest subtopic");
    expect(text).toContain("differs from every subtopic's title");
    expect(text).toContain("must differ from the title of its parent topic");
    expect(text).toContain("sums up the whole range of the topic");
    expect(topicNamePromptVersion).toBe("topic-name-v2");
    expect(promptDefinition("topic.name").defaultVersion).toBe("2");
  });

  it("asks again only for the rejected topics and says what was wrong", () => {
    const retry = call(0);
    retry.groups = [
      {
        ...retry.groups[0]!,
        topics: retry.groups[0]!.topics.filter((item) => item.alias === "T2")
      }
    ];
    const text = buildTopicNameRepairPrompt(
      retry,
      input,
      'T2: the title "Mente" repeats the parent title "Mente"'
    );
    expect(text).toContain('{"alias":"T2","size":9,"notes":');
    expect(text).not.toContain('{"alias":"T1","size"');
    expect(text).not.toContain("Recuperação com feedback");
    expect(text).toContain("was rejected");
    expect(text).toContain('T2: the title "Mente" repeats the parent title "Mente"');
  });

  it("is declared in the catalog with typed variables and no hand-written numbers", () => {
    const definition = promptDefinition("topic.name");
    expect(definition.task).toBe("structured-output");
    const types = Object.fromEntries(definition.variables.map((v) => [v.key, v.valueType]));
    expect(types).toEqual({
      content_language: "text",
      title_max_chars: "integer",
      description_max_chars: "integer",
      max_aliases: "integer",
      topics: "list",
      output_contract: "text"
    });
    expect(definition.fragmentIds).toContain("shared.output_language");
    expect(promptDefinition("topic.name.repair").fragmentIds).toContain("topic.name");
    for (const variable of definition.variables) {
      for (const locale of Object.values(variable.description)) {
        expect(locale).not.toContain("[[missing");
      }
    }
    // The template carries no copy of the limits: they come from configuration.
    expect(definition.fields[0]!.template).not.toMatch(/\b(80|200)\b/u);
  });
});

describe("the Areas prompt", () => {
  const areas = {
    contentLanguage: "es",
    areas: { target: 10, min: 7, max: 16 },
    pinned: [{ alias: "A1", title: "Memoria", description: null }],
    topics: [
      { alias: "T1", titles: ["Repaso espaciado", "Recuperación"] },
      { alias: "T2", titles: ["Mareas"] }
    ]
  };

  it("renders the bounds, the pinned Areas and the aliased topics", () => {
    const text = buildTopicAreasPrompt(areas);
    expect(text).toContain("Spanish");
    expect(text).toContain("about 10 Areas, never fewer than 7 and never more than 16");
    expect(text).toContain('[{"alias":"A1","title":"Memoria"}]');
    expect(text).toContain('{"alias":"T1","titles":["Repaso espaciado","Recuperación"]}');
    expect(text).not.toMatch(/%[a-z_]+%/u);
  });

  it("parses both shapes of an Areas answer and rejects anything else", () => {
    const answer = {
      areas: [
        { alias: "A1", members: ["T1"] },
        { new: { title: "Océanos", description: "Mares y corrientes." }, members: ["T2"] }
      ]
    };
    expect(parseTopicAreasOutput(answer).areas).toHaveLength(2);
    expect(
      parseTopicAreasOutput(`\`\`\`json\n${JSON.stringify(answer)}\n\`\`\``).areas
    ).toHaveLength(2);
    expect(TopicAreasOutputSchema.safeParse({ areas: [{ members: ["T1"] }] }).success).toBe(false);
    expect(() => parseTopicAreasOutput("not json")).toThrow();
  });

  it("follows the grouping prompt with what was wrong, in the language the titles stay in", () => {
    const base = buildTopicAreasPrompt(areas);
    const issues = "Topics in no Area (put each in exactly one Area): T6, T9";
    const text = buildTopicAreasRepairPrompt(base, "es", issues);
    expect(text.startsWith(`${base}\n\n`)).toBe(true);
    const repair = text.slice(base.length);
    expect(repair).toContain("was rejected");
    expect(repair).toContain(issues);
    expect(repair).toContain("title and description in Spanish");
    expect(repair).toContain("every topic alias in exactly one Area");
    expect(text).not.toMatch(/%[a-z_]+%/u);
    // Content only: the same problems give the same prompt, and no ID is in it.
    expect(buildTopicAreasRepairPrompt(base, "es", issues)).toBe(text);
    expect(text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/u);
  });

  it("is declared in the catalog next to the grouping prompt", () => {
    const definition = promptDefinition("topic.areas.repair");
    expect(definition.task).toBe("structured-output");
    expect(definition.variables.map((variable) => variable.key).sort()).toEqual([
      "content_language",
      "validation_errors"
    ]);
    expect(definition.fragmentIds).toContain("topic.areas");
    expect(definition.fragmentIds).toContain("shared.output_language");
  });
});

describe("the Areas call's own grammar (SOAK24B repair R1)", () => {
  type Json = Record<string, unknown>;
  // Areas 7..16, fan-out cap 16.
  const treeConfig = defaultTopicTreeConfig;
  const aliases = (from: number, to: number, prefix = "T"): string[] =>
    Array.from({ length: to - from + 1 }, (_, index) => `${prefix}${from + index}`);
  const unitsOf = (count: number) => aliases(1, count).map((alias) => ({ alias }));
  const fixedArea = (alias: string, kept: number) => ({
    alias,
    kept: Array.from({ length: kept }, (_, index) => `${alias}-kept-${index}`)
  });
  const callOf = (units: number, fixed: ReturnType<typeof fixedArea>[] = []) =>
    topicAreasCallContract({ units: unitsOf(units), fixed }, treeConfig);
  /** The `areas` node of the grammar a runtime that constrains decoding is sent. */
  function areasNode(units: number, fixed: ReturnType<typeof fixedArea>[] = []): Json {
    const grammar = grammarSchemaForContract(callOf(units, fixed));
    if (!grammar) throw new Error("no grammar");
    return ((grammar.schema as Json).properties as Json).areas as Json;
  }
  const newArea = (n: number, members: string[]) => ({
    new: { title: `Área ${n}`, description: "O que ela reúne." },
    members
  });
  /** Seven new Areas over T1..T39 (6, 6, 6, 6, 6, 5 and 4 topics). */
  const sevenAreas = () => [
    newArea(1, aliases(1, 6)),
    newArea(2, aliases(7, 12)),
    newArea(3, aliases(13, 18)),
    newArea(4, aliases(19, 24)),
    newArea(5, aliases(25, 30)),
    newArea(6, aliases(31, 35)),
    newArea(7, aliases(36, 39))
  ];

  it("with no pinned Area: new Areas only, members from the call's aliases, 7 to 16 of them", () => {
    const areas = areasNode(39);
    expect(areas).toMatchObject({ type: "array", minItems: 7, maxItems: 16 });
    const item = areas.items as Json;
    expect(item.anyOf).toBeUndefined();
    expect(Object.keys(item.properties as Json).sort()).toEqual(["members", "new"]);
    expect((item.properties as Json).members).toEqual({
      type: "array",
      minItems: 1,
      maxItems: 16,
      items: { type: "string", enum: aliases(1, 39) }
    });
  });

  it("with pinned Areas: one alias branch naming those with room, one members schema for both", () => {
    // A1 keeps 15 children (room 1), A2 keeps 3 (room 13).
    const areas = areasNode(20, [fixedArea("A1", 15), fixedArea("A2", 3)]);
    // max(7 - 2, ceil((20 - 14) / 16)) = 5; (16 - 2) new Areas + 2 pinned entries = 16.
    expect(areas).toMatchObject({ minItems: 5, maxItems: 16 });
    const branches = (areas.items as Json).anyOf as Json[];
    expect(branches).toHaveLength(2);
    const [pinned, fresh] = branches.map((branch) => branch.properties as Json) as [Json, Json];
    expect(pinned.alias).toEqual({ type: "string", enum: ["A1", "A2"] });
    expect(Object.keys(fresh).sort()).toEqual(["members", "new"]);
    expect(pinned.members).toEqual(fresh.members);
  });

  it("gives a full pinned Area no alias value, and no alias branch when none has room", () => {
    const one = areasNode(20, [fixedArea("A1", 16), fixedArea("A2", 2)]);
    const [pinned] = (one.items as Json).anyOf as Json[];
    expect((pinned!.properties as Json).alias).toEqual({ type: "string", enum: ["A2"] });
    const none = areasNode(20, [fixedArea("A1", 16)]);
    expect((none.items as Json).anyOf).toBeUndefined();
    expect(Object.keys((none.items as Json).properties as Json).sort()).toEqual([
      "members",
      "new"
    ]);
  });

  it("clamps the item bounds so the grammar can always be satisfied", () => {
    expect(areasNode(5)).toMatchObject({ minItems: 5, maxItems: 16 });
    expect(areasNode(200)).toMatchObject({ minItems: 13, maxItems: 16 });
    // More fixed Areas than the band holds, all full: one new Area at most, and at least one.
    const full = Array.from({ length: 17 }, (_, index) => fixedArea(`A${index + 1}`, 16));
    expect(areasNode(40, full)).toMatchObject({ minItems: 1, maxItems: 1 });
    // A grid of unit counts and fixed Areas: 1 <= minItems <= maxItems, minItems <= units.
    for (const units of [1, 2, 3, 7, 16, 39, 83, 112, 113, 255, 256, 400])
      for (const fixed of [0, 1, 2, 6, 16, 20])
        for (const kept of [0, 3, 15, 16]) {
          const areas = areasNode(
            units,
            Array.from({ length: fixed }, (_, index) => fixedArea(`A${index + 1}`, kept))
          );
          const label = `${units} units, ${fixed} fixed keeping ${kept}`;
          expect(areas.minItems as number, label).toBeGreaterThanOrEqual(1);
          expect(areas.minItems as number, label).toBeLessThanOrEqual(areas.maxItems as number);
          expect(areas.minItems as number, label).toBeLessThanOrEqual(units);
        }
  });

  it("rejects an alias entry with no pinned Area and a member that is no topic of the call", () => {
    const contract = callOf(39).callContract!;
    expect(contract.safeParse({ areas: sevenAreas() }).success).toBe(true);
    // The soak's answers: alias entries naming topics, with no pinned Area to name.
    expect(contract.safeParse({ areas: [{ alias: "T1", members: ["T1"] }] }).success).toBe(false);
    const aliasEntry = [{ alias: "T1", members: ["T1"] }, ...sevenAreas().slice(1)];
    expect(contract.safeParse({ areas: aliasEntry }).success).toBe(false);
    const unknownTopic = sevenAreas();
    unknownTopic[6] = newArea(7, [...aliases(36, 39), "T99"]);
    expect(contract.safeParse({ areas: unknownTopic }).success).toBe(false);
    // Too few Areas for the band, and an empty Area.
    expect(contract.safeParse({ areas: sevenAreas().slice(1) }).success).toBe(false);
    const empty = [...sevenAreas(), newArea(8, [])];
    expect(contract.safeParse({ areas: empty }).success).toBe(false);
  });

  it("accepts only answers the static contract and the parser accept too", () => {
    const pinned = callOf(20, [fixedArea("A1", 15), fixedArea("A2", 3)]).callContract!;
    const rest = [
      { alias: "A2", members: aliases(2, 6) },
      newArea(1, aliases(7, 10)),
      newArea(2, aliases(11, 14)),
      newArea(3, aliases(15, 20))
    ];
    const free = { areas: sevenAreas() };
    const withPinned = { areas: [{ alias: "A1", members: ["T1"] }, ...rest] };
    expect(callOf(39).callContract!.safeParse(free).success).toBe(true);
    expect(pinned.safeParse(withPinned).success).toBe(true);
    for (const answer of [free, withPinned]) {
      expect(TopicAreasOutputSchema.safeParse(answer).success).toBe(true);
      expect(parseTopicAreasOutput(JSON.stringify(answer))).toEqual(answer);
    }
    // A pinned Area that is not one of the call's.
    const unknownArea = { areas: [{ alias: "A3", members: ["T1"] }, ...rest] };
    expect(pinned.safeParse(unknownArea).success).toBe(false);
  });

  it("keeps the static contract's name and remote strict schema; no topic, no call grammar", () => {
    const contract = callOf(39);
    expect(contract.name).toBe("topic_areas");
    expect(contract.contract).toBe(TopicAreasOutputSchema);
    expect(outputSchemaForContract(contract)).toEqual(
      outputSchemaForContract(topicAreasOutputContract)
    );
    expect(topicAreasCallContract({ units: [], fixed: [] }, treeConfig)).toBe(
      topicAreasOutputContract
    );
  });

  it("falls back to the static grammar when the call's is too large for the emitter", () => {
    const pinned = Array.from({ length: 20 }, (_, index) => fixedArea(`A${index + 1}`, 0));
    // One shared members schema: 400 topics and 20 pinned Areas still fit (about 6 KB).
    const fits = callOf(400, pinned);
    const fitting = toGrammarJsonSchema(fits.callContract!, fits.name);
    expect(fitting).not.toBeNull();
    expect(JSON.stringify(fitting!.schema).length).toBeLessThan(grammarSchemaMaxCharacters);
    // 5,000 topics write the alias list twice (about 78 KB): over the limit.
    const large = callOf(5_000, pinned);
    expect(large.callContract).toBeDefined();
    expect(toGrammarJsonSchema(large.callContract!, large.name)).toBeNull();
    expect(grammarSchemaForContract(large)).toEqual(
      grammarSchemaForContract(topicAreasOutputContract)
    );
  });
});

describe("the gate instruction", () => {
  it("is plain text for a dedicated ranker, with no language fragment", () => {
    const text = topicGateInstruction();
    expect(text).toMatch(/^Given a note, retrieve the topic it belongs to/u);
    expect(text).not.toContain("%");
    const definition = promptDefinition("topic.gate.instruction");
    expect(definition.task).toBe("reranking");
    expect(definition.variables).toEqual([]);
    expect(definition.fragmentIds).not.toContain("shared.output_language");
    expect(renderPrompt("topic.gate.instruction")).toBe(text);
  });
});

describe("the overview prompts", () => {
  const overview = {
    contentLanguage: "fr",
    topic: {
      title: "Sommeil et mémoire",
      description: "Comment le sommeil consolide les souvenirs."
    },
    evidence: [
      {
        title: "Le sommeil profond consolide",
        idea: "Le sommeil profond consolide la mémoire.",
        source: "Livre du sommeil",
        passage:
          "Pendant le sommeil profond, le cerveau rejoue les souvenirs. %topic% reste du texte."
      },
      {
        title: "Les siestes aident",
        idea: "Une courte sieste améliore l'attention.",
        source: "Article",
        passage: "Une sieste de vingt minutes améliore l'attention l'après-midi."
      }
    ]
  };

  it("renders the language, the limit, the topic and the numbered evidence, untrusted text left literal", () => {
    const text = buildTopicOverviewPrompt(overview);
    expect(text).toContain("French");
    expect(text).toContain("at most 5 short paragraphs");
    expect(text).toContain('{"title":"Sommeil et mémoire","description":"Comment le sommeil');
    expect(text).toContain('{"n":1,"title":"Le sommeil profond consolide"');
    expect(text).toContain('{"n":2,"title":"Les siestes aident"');
    expect(text).toContain('"source":"Livre du sommeil"');
    expect(text).toContain("%topic% reste du texte.");
    expect(text).toContain('"citations":[1,2,3]');
    expect(text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/u);
    const unnamed = buildTopicOverviewPrompt({
      ...overview,
      topic: { title: null, description: null }
    });
    expect(unnamed).toContain('Topic:\n{"title":null}');
  });

  it("is a function of content: the same evidence gives the same prompt", () => {
    expect(buildTopicOverviewPrompt(overview)).toBe(
      buildTopicOverviewPrompt(structuredClone(overview))
    );
    expect(
      buildTopicOverviewPrompt({ ...overview, evidence: [...overview.evidence].reverse() })
    ).not.toBe(buildTopicOverviewPrompt(overview));
  });

  it("repairs once with what was wrong, and parses fenced or bare JSON", () => {
    const prompt = buildTopicOverviewPrompt(overview);
    const repair = buildTopicOverviewRepairPrompt(prompt, "Paragraph 1 cites [7].");
    expect(repair.startsWith(prompt)).toBe(true);
    expect(repair).toContain("was rejected");
    expect(repair).toContain("Paragraph 1 cites [7].");
    const answer = { paragraphs: [{ text: "Texte [1].", citations: [1] }] };
    expect(parseTopicOverviewOutput(JSON.stringify(answer))).toEqual(answer);
    expect(parseTopicOverviewOutput(`\`\`\`json\n${JSON.stringify(answer)}\n\`\`\``)).toEqual(
      answer
    );
  });

  it("is declared in the catalog with typed variables; the support check is a ranker instruction", () => {
    const definition = promptDefinition("topic.overview");
    expect(definition.task).toBe("structured-output");
    const types = Object.fromEntries(definition.variables.map((v) => [v.key, v.valueType]));
    expect(types).toEqual({
      content_language: "text",
      max_paragraphs: "integer",
      topic: "object",
      evidence: "list",
      output_contract: "text"
    });
    expect(definition.fragmentIds).toContain("shared.output_language");
    expect(promptDefinition("topic.overview.repair").fragmentIds).toContain("topic.overview");
    for (const variable of definition.variables) {
      for (const locale of Object.values(variable.description)) {
        expect(locale).not.toContain("[[missing");
      }
    }
    const support = promptDefinition("topic.overview.support");
    expect(support.task).toBe("reranking");
    expect(support.variables).toEqual([]);
    expect(support.fragmentIds).not.toContain("shared.output_language");
    const instruction = topicOverviewSupportInstruction();
    expect(instruction).toMatch(/^Given a sentence from a summary/u);
    expect(instruction).not.toContain("%");
  });
});

describe("the overview patch prompt (REFRESH, F4 D17)", () => {
  const patch = {
    contentLanguage: "fr",
    topic: { title: "Sommeil et mémoire", description: null },
    paragraphs: ["Le sommeil profond consolide la mémoire [1]. Les siestes aident [2]."],
    cited: [
      { source: "Livre du sommeil", excerpt: "Pendant le sommeil profond, le cerveau rejoue." },
      { source: "Article", excerpt: "Une sieste de vingt minutes améliore l'attention." }
    ],
    evidence: [
      {
        title: "Le manque de sommeil nuit",
        idea: "Le manque de sommeil réduit la mémoire.",
        source: "Étude",
        passage: "Une nuit blanche réduit le rappel du lendemain. %evidence% reste du texte."
      },
      {
        title: "Les rêves trient",
        idea: "Les rêves trient les souvenirs.",
        source: "Revue",
        passage: "Le sommeil paradoxal trie ce qui sera gardé."
      }
    ],
    maxParagraphs: 3
  };

  it("shows the stored text as final, its citations E1..Ek and the new evidence numbered after them", () => {
    const text = buildTopicOverviewPatchPrompt(patch);
    expect(text).toMatch(/^Extend the short overview of one topic/u);
    expect(text).toContain("French");
    expect(text).toContain("at most 3 new short paragraphs");
    expect(text).toContain("never repeat, rewrite or correct it");
    expect(text).toContain(
      'Overview:\n["Le sommeil profond consolide la mémoire [1]. Les siestes aident [2]."]'
    );
    expect(text).toContain('{"n":1,"source":"Livre du sommeil","excerpt":"Pendant le sommeil');
    expect(text).toContain('{"n":2,"source":"Article"');
    expect(text).toContain('{"n":3,"title":"Le manque de sommeil nuit"');
    expect(text).toContain('{"n":4,"title":"Les rêves trient"');
    expect(text).toContain("%evidence% reste du texte.");
    expect(text).toContain('"divergences":[{"existing":"E2","new":"E7"');
    expect(text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/u);
  });

  it("is a function of content: the same stored text and evidence give the same prompt", () => {
    expect(buildTopicOverviewPatchPrompt(patch)).toBe(
      buildTopicOverviewPatchPrompt(structuredClone(patch))
    );
    expect(
      buildTopicOverviewPatchPrompt({ ...patch, evidence: [...patch.evidence].reverse() })
    ).not.toBe(buildTopicOverviewPatchPrompt(patch));
  });

  it("is declared in the catalog with typed variables, a strict contract and the overview's repair", () => {
    const definition = promptDefinition("topic.overview.patch");
    expect(definition.task).toBe("structured-output");
    expect(definition.defaultVersion).toBe("1");
    const types = Object.fromEntries(definition.variables.map((v) => [v.key, v.valueType]));
    expect(types).toEqual({
      content_language: "text",
      max_paragraphs: "integer",
      topic: "object",
      overview_paragraphs: "list",
      cited_evidence: "list",
      evidence: "list",
      output_contract: "text"
    });
    expect(definition.fragmentIds).toContain("shared.output_language");
    for (const variable of definition.variables)
      for (const locale of Object.values(variable.description))
        expect(locale).not.toContain("[[missing");
    for (const locale of Object.values(definition.title)) expect(locale).not.toContain("[[missing");
    expect(topicOverviewPatchOutputContract.name).toBe("topic_overview_patch");
    const repair = buildTopicOverviewRepairPrompt(buildTopicOverviewPatchPrompt(patch), "x");
    expect(repair).toContain("was rejected");
  });
});
