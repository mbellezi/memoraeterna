import {
  grammarSchemaForContract,
  grammarSchemaMaxCharacters,
  outputSchemaForContract,
  promptDefinition,
  toGrammarJsonSchema
} from "@app/domain";
import {
  defaultTopicTreeConfig,
  packNamingCalls,
  retryCall,
  statesContentLanguage,
  validateNamingOutput
} from "@app/domain/topic-tree";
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
  topicNamePromptVersion,
  topicNamingCallContract,
  topicNamingLanguageCode,
  topicNamingOutputContract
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
    expect(text).toContain(
      '"title":"Recuperação com feedback","idea":"Recuperação com feedback: ideia"'
    );
    // An internal topic shows its subtopics, larger first, with their sizes and a few notes.
    expect(text).toContain(
      '{"alias":"T4","size":40,"subtopics":[{"title":"Vulcões","size":25,"notes":[{"title":"Erupções explosivas"'
    );
    expect(text).toContain('{"title":null,"size":15,"notes":[{"title":"Placas tectônicas"');
    // The title of a parent named after its children is shown as its parent (SOAK24B repair R5):
    // the template reads null as a parent with no name.
    expect(text).toContain('"parent":"Ciências da Terra"');
    expect(text).not.toContain('"parent":null');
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

describe("the naming call's own grammar (SOAK24B repair R5, N2-shape)", () => {
  type Json = Record<string, unknown>;
  const answerOf = (aliases: readonly string[], extra: Json = {}) => ({
    topics: aliases.map((alias, index) => ({
      alias,
      title: `Assunto ${["um", "dois", "três", "quatro"][index] ?? "outro"} das notas`,
      description: "Uma frase curta sobre o assunto do tópico e das suas notas.",
      aliases: ["Outro nome"],
      language: "pt-BR",
      ...extra
    }))
  });
  const grammarOf = (contract: ReturnType<typeof topicNamingCallContract>) => {
    const schema = grammarSchemaForContract(contract)!.schema as Json;
    const topics = (schema.properties as Json).topics as Json;
    return { schema, topics, items: topics.prefixItems as Json[] };
  };

  it("is a closed tuple of the asked aliases, in order, with the storage limits as guards", () => {
    const contract = topicNamingCallContract(call(0), "pt-BR", config);
    expect(contract.name).toBe("topic_naming");
    const { schema, topics, items } = grammarOf(contract);
    expect(schema.additionalProperties).toBe(false);
    expect(topics).toMatchObject({ type: "array", minItems: 4, maxItems: 4, items: false });
    expect(items.map((item) => (item.properties as Json).alias)).toEqual(
      ["T1", "T2", "T3", "T4"].map((alias) => ({ type: "string", const: alias }))
    );
    for (const item of items) {
      expect(item.additionalProperties).toBe(false);
      expect([...(item.required as string[])].sort()).toEqual([
        "alias",
        "description",
        "language",
        "title"
      ]);
      const properties = item.properties as Json;
      expect(properties.title).toEqual({ type: "string", minLength: 1, maxLength: 120 });
      expect(properties.description).toEqual({ type: "string", minLength: 1, maxLength: 400 });
      expect(properties.aliases).toEqual({
        type: "array",
        maxItems: config.maxAliases,
        items: { type: "string", minLength: 1, maxLength: 120 }
      });
      expect(properties.language).toEqual({ type: "string", const: "pt-BR" });
    }
    // Runaway guards, never the prompt's 80 and 200 (a cut string would be kept).
    expect(JSON.stringify(schema)).not.toMatch(/"maxLength":(80|200)\b/u);
  });

  it("states the language the validator accepts for each content language", () => {
    for (const [content, code] of [
      ["pt-BR", "pt-BR"],
      ["pt", "pt-BR"],
      ["pt-PT", "pt-BR"],
      ["en", "en"],
      ["en-GB", "en"],
      ["es", "es"],
      ["fr", "fr"],
      ["it", "it"],
      ["de", "de"]
    ] as const) {
      expect(topicNamingLanguageCode(content)).toBe(code);
      expect(statesContentLanguage(code, content)).toBe(true);
      const { items } = grammarOf(topicNamingCallContract(call(0), content, config));
      expect((items[0]!.properties as Json).language).toEqual({ type: "string", const: code });
    }
  });

  it("takes what the validator can use and refuses what it would reject for shape", () => {
    const { callContract } = topicNamingCallContract(call(0), "pt-BR", config);
    const aliases = ["T1", "T2", "T3", "T4"];
    const valid = [
      answerOf(aliases),
      {
        topics: answerOf(aliases).topics.map((item) => {
          const { aliases: left, ...rest } = item;
          void left;
          return rest;
        })
      }
    ];
    for (const answer of valid) {
      expect(callContract!.safeParse(answer).success).toBe(true);
      expect(topicNamingOutputContract.contract.safeParse(answer).success).toBe(true);
      // What the grammar removes never comes back from the validator on an accepted answer.
      const kinds = validateNamingOutput(answer, call(0), {
        contentLanguage: "pt-BR",
        config
      }).rejected.map((item) => item.reason);
      for (const kind of ["malformed", "missing", "duplicate_answer", "language_mismatch"])
        expect(kinds).not.toContain(kind);
    }
    const one = answerOf(aliases).topics;
    const invalid = [
      { topics: one.slice(0, 3) },
      { topics: [one[1], one[0], one[2], one[3]] },
      { topics: [...one, one[3]] },
      { topics: [{ ...one[0], alias: "T9" }, ...one.slice(1)] },
      answerOf(aliases, { language: "en" }),
      answerOf(aliases, { title: "" }),
      answerOf(aliases, { title: "x".repeat(121) }),
      answerOf(aliases, { description: "y".repeat(401) }),
      answerOf(aliases, { aliases: ["a", "b", "c", "d", "e", "f"] }),
      answerOf(aliases, { note: "a member the contract does not name" }),
      { topics: one, extra: true }
    ];
    for (const answer of invalid) expect(callContract!.safeParse(answer).success).toBe(false);
  });

  it("covers only the retried aliases on the re-ask, and none for a call with no topic", () => {
    const first = call(0);
    const validation = validateNamingOutput(answerOf(["T1", "T3"]), first, {
      contentLanguage: "pt-BR",
      config
    });
    const retry = retryCall(first, validation)!;
    const { items } = grammarOf(topicNamingCallContract(retry, "pt-BR", config));
    expect(items.map((item) => ((item.properties as Json).alias as Json).const)).toEqual([
      "T2",
      "T4"
    ]);
    expect(topicNamingCallContract({ groups: [] }, "pt-BR", config)).toBe(
      topicNamingOutputContract
    );
  });

  it("fits a full call of 24 topics within the size the emitter sends", () => {
    const wide = packNamingCalls(
      [
        {
          parentId: uuid(100),
          parentTitle: "Aprendizagem",
          namedSiblings: [],
          topics: Array.from({ length: config.maxTopicsPerCall }, (_, index) =>
            topic(index + 1, `Nota ${index + 1}`)
          )
        }
      ],
      config.maxTopicsPerCall
    )[0]!;
    const contract = topicNamingCallContract(wide, "pt-BR", config);
    const narrowed = toGrammarJsonSchema(contract.callContract!, contract.name);
    expect(narrowed).not.toBeNull();
    expect(JSON.stringify(narrowed!.schema).length).toBeLessThan(grammarSchemaMaxCharacters);
    expect(grammarOf(contract).items).toHaveLength(24);
  });

  it("leaves the remote strict schema and the static grammar as they are", () => {
    const contract = topicNamingCallContract(call(0), "pt-BR", config);
    expect(contract.contract).toBe(topicNamingOutputContract.contract);
    expect(contract.strictContract).toBe(topicNamingOutputContract.strictContract);
    expect(outputSchemaForContract(contract)).toEqual(
      outputSchemaForContract(topicNamingOutputContract)
    );
    expect(grammarSchemaForContract(topicNamingOutputContract)).toEqual(
      toGrammarJsonSchema(topicNamingOutputContract.contract, "topic_naming")
    );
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
  const fixedArea = (alias: string, kept: number, title: string | null = `Fixa ${alias}`) => ({
    alias,
    title,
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
    // At least floor(39 / 16) = 2 topics in a new Area (R1c).
    expect((item.properties as Json).members).toEqual({
      type: "array",
      minItems: 2,
      maxItems: 16,
      items: { type: "string", enum: aliases(1, 39) }
    });
  });

  it("gives a new Area a floor (R1c): min(U / most, (U - R) / least)", () => {
    const floorOf = (units: number, fixed: ReturnType<typeof fixedArea>[] = []) => {
      const areas = areasNode(units, fixed);
      return ((areas.items as Json).properties as Json).members as Json;
    };
    // The replay's unpinned inputs: min(82 / 16, 82 / 7) = 5, so 16 Areas place at least 80;
    // 83 topics 5, 40 topics 2, 49 topics 3.
    expect(floorOf(82)).toMatchObject({ minItems: 5, maxItems: 16 });
    expect(floorOf(83)).toMatchObject({ minItems: 5 });
    expect(floorOf(40)).toMatchObject({ minItems: 2 });
    expect(floorOf(49)).toMatchObject({ minItems: 3 });
    // Pinned, db7cec31 (rooms 11 + 8, 5..14 new Areas): min(36 / 14, (36 - 19) / 5) = min(2, 3)
    // = 2. With 120 topics (7..14): min(120 / 14, 101 / 7) = min(8, 14) = 8. Pinned entries keep
    // 0..room.
    const db = [fixedArea("A1", 5), fixedArea("A2", 8)];
    expect(floorOf(36, db)).toMatchObject({ minItems: 2 });
    expect(floorOf(120, db)).toMatchObject({ minItems: 8 });
    // Rooms filled first bound it: A1 and A2 with room 16 each, 40 topics, 5..14 new Areas:
    // min(40 / 14, (40 - 32) / 5) = min(2, 1) = 1.
    expect(floorOf(40, [fixedArea("A1", 0), fixedArea("A2", 0)])).toMatchObject({ minItems: 1 });
    const pinnedMembers = ((areasNode(120, db).prefixItems as Json[])[0]!.properties as Json)
      .members as Json;
    expect(pinnedMembers.minItems).toBeUndefined();
    // The band's maximum lowers the most and raises the floor: 10 full fixed Areas leave 4 to 6
    // new Areas for 60 topics, min(60 / 6, 60 / 4) = 10.
    const tenFull = Array.from({ length: 10 }, (_, index) => fixedArea(`A${index + 1}`, 16));
    expect(areasNode(60, tenFull)).toMatchObject({ minItems: 4, maxItems: 6 });
    expect(floorOf(60, tenFull)).toMatchObject({ minItems: 10 });
    // A decoding aid only: the answer contract and the parser take a shorter Area.
    const short = { areas: Array.from({ length: 7 }, (_, n) => newArea(n + 1, [`T${n + 1}`])) };
    expect(callOf(82).callContract!.safeParse(short).success).toBe(false);
    expect(TopicAreasOutputSchema.safeParse(short).success).toBe(true);
  });

  /** The JSON schema of a new Area over T1..T`units` with at least `floor` topics. */
  const newAreaNode = (units: number, floor = 1): Json => ({
    type: "object",
    properties: {
      new: {
        type: "object",
        properties: {
          title: { type: "string", minLength: 1 },
          description: { type: "string", minLength: 1 }
        },
        required: ["title", "description"],
        additionalProperties: false
      },
      members: {
        type: "array",
        minItems: floor,
        maxItems: 16,
        items: { type: "string", enum: aliases(1, units) }
      }
    },
    required: ["new", "members"],
    additionalProperties: false
  });
  /** The JSON schema of the entry of pinned Area `alias`, at most `room` members. */
  const pinnedNode = (alias: string, room: number, units: number): Json => ({
    type: "object",
    properties: {
      alias: { type: "string", const: alias },
      members: { type: "array", maxItems: room, items: { type: "string", enum: aliases(1, units) } }
    },
    required: ["alias", "members"],
    additionalProperties: false
  });

  it("with pinned Areas (replay db7cec31): each pinned entry once, first, then new Areas", () => {
    // 36 topics; A1 keeps 5 children (room 11), A2 keeps 8 (room 8); band 7..16.
    const areas = areasNode(36, [fixedArea("A1", 5), fixedArea("A2", 8)]);
    // New Areas: max(7 - 2, ceil((36 - 19) / 16)) = 5 .. min(16 - 2, 36) = 14; plus the 2 entries.
    expect(areas).toEqual({
      type: "array",
      prefixItems: [pinnedNode("A1", 11, 36), pinnedNode("A2", 8, 36)],
      items: newAreaNode(36, 2),
      minItems: 7,
      maxItems: 16
    });
    const contract = callOf(36, [fixedArea("A1", 5), fixedArea("A2", 8)]).callContract!;
    // Five new Areas of two topics each (the floor, R1c), from T`from + 1` on.
    const fresh = (from: number) =>
      [1, 2, 3, 4, 5].map((n) => newArea(n, [`T${from + 2 * n - 1}`, `T${from + 2 * n}`]));
    const head = [
      { alias: "A1", members: aliases(1, 11) },
      { alias: "A2", members: [] }
    ];
    // A pinned Area with no new topic, and the band's five new Areas.
    expect(contract.safeParse({ areas: [...head, ...fresh(11)] }).success).toBe(true);
    // The replay's failures: a pinned Area repeated, no new Area; a pinned entry after a new one;
    // fewer new Areas than the band leaves; more topics than a pinned Area's room.
    const repeats = ["A1", "A2", "A1", "A1", "A1", "A1", "A1"].map((alias, n) => ({
      alias,
      members: [`T${n + 1}`]
    }));
    expect(contract.safeParse({ areas: repeats }).success).toBe(false);
    const late = [head[0], ...fresh(11), head[1]];
    expect(contract.safeParse({ areas: late }).success).toBe(false);
    expect(contract.safeParse({ areas: [...head, ...fresh(11).slice(1)] }).success).toBe(false);
    const over = [{ alias: "A1", members: aliases(1, 12) }, head[1], ...fresh(12)];
    expect(contract.safeParse({ areas: over }).success).toBe(false);
  });

  it("leaves a full pinned Area out of the tuple, and no tuple when none has room", () => {
    const one = areasNode(20, [fixedArea("A1", 16), fixedArea("A2", 2)]);
    // A1 counts towards the band (max(7 - 2, ...) = 5 .. 14 new Areas) but takes no entry.
    expect(one).toMatchObject({ minItems: 6, maxItems: 15 });
    expect(one.prefixItems).toEqual([pinnedNode("A2", 14, 20)]);
    const none = areasNode(20, [fixedArea("A1", 16)]);
    expect(none.prefixItems).toBeUndefined();
    expect(none).toEqual({ type: "array", items: newAreaNode(20), minItems: 6, maxItems: 15 });
  });

  it("gives an untitled fixed Area (not in the prompt) no entry and no usable room", () => {
    // A2 has no title: the prompt shows A1 and A3 only. 40 topics, band 7..16, every room 13.
    const fixed = [fixedArea("A1", 3), fixedArea("A2", 3, null), fixedArea("A3", 3)];
    const areas = areasNode(40, fixed);
    expect((areas.prefixItems as Json[]).map((entry) => (entry.properties as Json).alias)).toEqual([
      { type: "string", const: "A1" },
      { type: "string", const: "A3" }
    ]);
    // F = 3 for the band: 4 .. 13 new Areas; A2's room is not the model's to fill.
    expect(areas).toMatchObject({ minItems: 2 + 4, maxItems: 2 + 13 });
    // Where the rooms decide (band 4..16, so the band alone asks 1 new Area): 60 topics, the named
    // rooms (26) leave 34 topics for new Areas (3 of them); counting A2's room would leave 21 (2).
    const tight = { ...treeConfig, areas: { ...treeConfig.areas, min: 4 } };
    const node = (input: ReturnType<typeof fixedArea>[]) => {
      const call = topicAreasCallContract({ units: unitsOf(60), fixed: input }, tight);
      const schema = toGrammarJsonSchema(call.callContract!, call.name)!.schema as Json;
      return (schema.properties as Json).areas as Json;
    };
    expect(node(fixed)).toMatchObject({ minItems: 2 + 3 });
    const titled = [fixedArea("A1", 3), fixedArea("A2", 3), fixedArea("A3", 3)];
    expect(node(titled)).toMatchObject({ minItems: 3 + 2 });
    // The answer that names A2 is refused.
    const contract = callOf(40, fixed).callContract!;
    const head = [
      { alias: "A1", members: [] },
      { alias: "A2", members: ["T1"] }
    ];
    // Four new Areas at the floor min(40 / 13, (40 - 26) / 4) = 3 (R1c).
    const four = [1, 2, 3, 4].map((n) => newArea(n, aliases(3 * n - 1, 3 * n + 1)));
    expect(contract.safeParse({ areas: [...head, ...four] }).success).toBe(false);
    const named = [head[0], { alias: "A3", members: ["T1"] }, ...four];
    expect(contract.safeParse({ areas: named }).success).toBe(true);
  });

  it("clamps the item bounds so the grammar can always be satisfied", () => {
    expect(areasNode(5)).toMatchObject({ minItems: 5, maxItems: 5 });
    expect(areasNode(200)).toMatchObject({ minItems: 13, maxItems: 16 });
    // More fixed Areas than the band holds, all full: exactly one new Area.
    const full = Array.from({ length: 17 }, (_, index) => fixedArea(`A${index + 1}`, 16));
    expect(areasNode(40, full)).toMatchObject({ minItems: 1, maxItems: 1 });
    // As many pinned Areas as the band's maximum, with room: the pinned entries alone.
    const sixteen = Array.from({ length: 16 }, (_, index) => fixedArea(`A${index + 1}`, 3));
    expect(areasNode(40, sixteen)).toMatchObject({ minItems: 16, maxItems: 16 });
    // One pinned Area with room for every topic and 6 full ones: no new Area is needed.
    const full6 = Array.from({ length: 6 }, (_, index) => fixedArea(`A${index + 2}`, 16));
    const room = [fixedArea("A1", 0), ...full6];
    expect(areasNode(10, room)).toMatchObject({ minItems: 1, maxItems: 10 });
    // A grid of unit counts and fixed Areas: the pinned entries, then exactly the counts of new
    // Areas some valid answer has (F + n inside the band, every topic placed within the rooms and
    // n new Areas of at most hardMax, each new Area with a topic of its own), found by trying every
    // n. When no count works the grammar still has an answer. Every call grammar fits the emitter.
    const { min, max } = treeConfig.areas;
    const hardMax = treeConfig.fanOut.hardMax;
    let infeasible = 0;
    for (const units of [1, 2, 3, 7, 16, 39, 83, 112, 113, 255, 256, 400])
      for (const fixed of [0, 1, 2, 6, 16, 20])
        for (const kept of [0, 3, 15, 16]) {
          const label = `${units} units, ${fixed} fixed keeping ${kept}`;
          const call = callOf(
            units,
            Array.from({ length: fixed }, (_, index) => fixedArea(`A${index + 1}`, kept))
          );
          const grammar = toGrammarJsonSchema(call.callContract!, call.name);
          expect(grammar, label).not.toBeNull();
          const areas = ((grammar!.schema as Json).properties as Json).areas as Json;
          const prefix = ((areas.prefixItems as Json[] | undefined) ?? []).length;
          expect(prefix, label).toBe(kept < 16 ? fixed : 0);
          const least = (areas.minItems as number) - prefix;
          const most = (areas.maxItems as number) - prefix;
          const room = prefix * (hardMax - kept);
          const feasible = Array.from({ length: units + 1 }, (_, n) => n).filter(
            (n) => fixed + n >= min && fixed + n <= max && units <= room + n * hardMax
          );
          const items = areas.items as Json;
          const floor = ((items.properties as Json).members as Json).minItems as number;
          expect(floor, label).toBeGreaterThanOrEqual(1);
          expect(floor, label).toBeLessThanOrEqual(hardMax);
          if (feasible.length > 0) {
            expect([least, most], label).toEqual([feasible[0], feasible[feasible.length - 1]]);
            // R1c: the `least` new Areas the grammar forces stay possible without a repeated topic
            // even when every pinned room is filled first, and a full-length answer is possible
            // when the pinned Areas take nothing. (A floor of 1 is the grammar's own minimum.)
            expect(most * floor, label).toBeLessThanOrEqual(units);
            if (floor > 1) expect(least * floor, label).toBeLessThanOrEqual(units - room);
          } else {
            infeasible += 1;
            expect(least, label).toBeGreaterThanOrEqual(prefix === 0 ? 1 : 0);
            expect(least, label).toBeLessThanOrEqual(most);
          }
        }
    // The band cannot be met with 20 fixed Areas, nor with too few topics for the new Areas.
    expect(infeasible).toBeGreaterThan(0);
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
    // A1 keeps 15 children (room 1), A2 keeps 3 (room 13): the two entries, then 5 to 14 new Areas.
    const pinned = callOf(20, [fixedArea("A1", 15), fixedArea("A2", 3)]).callContract!;
    const rest = [
      { alias: "A2", members: aliases(2, 6) },
      newArea(1, aliases(7, 9)),
      newArea(2, aliases(10, 12)),
      newArea(3, aliases(13, 15)),
      newArea(4, aliases(16, 18)),
      newArea(5, aliases(19, 20))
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
    // Each pinned entry writes the alias list once more: 400 topics and 20 pinned Areas with room
    // (21 lists) still fit.
    const pinned = Array.from({ length: 20 }, (_, index) => fixedArea(`A${index + 1}`, 0));
    const fits = callOf(400, pinned);
    const fitting = toGrammarJsonSchema(fits.callContract!, fits.name);
    expect(fitting).not.toBeNull();
    expect(JSON.stringify(fitting!.schema).length).toBeLessThan(grammarSchemaMaxCharacters);
    // 5,000 topics: 21 alias lists of about 39 KB each, far over the limit.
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
