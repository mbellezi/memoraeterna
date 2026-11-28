import { describe, expect, it } from "vitest";
import { createTranslator } from "@app/i18n";
import type { TopicRelatedTopic } from "@app/domain";

import { connectionsLabel } from "../components/topic-page/topic-page-model";
import { connectionsDetail } from "../workspace/context-model";
import { topicConnections } from "../workspace/context/connections-tab";
import { sourceFixture } from "../workspace/panels/source/source-fixture";
import { connectionsTabCount } from "../workspace/panels/source/source-panel-model";
import { connectionCountParts, connectionCountWords } from "./connection-words";

// Gate U2 b review, 2: one count formatter. The same pair of numbers reads the same words on every
// surface that counts connections and suggestions, in Portuguese and French, at 0, 1 and 1,234.
const pairs: Array<[number, number]> = [
  [0, 0],
  [0, 1],
  [1, 0],
  [1, 1],
  [1234, 1234]
];
// The locale binds the number to its word with a no-break space; French groups digits with a
// narrow one. Both read as a space here.
const plain = (text: string | undefined) => text?.replace(/[\u00a0\u202f]/gu, " ");

describe("the app's one way to count connections", () => {
  it("reads the words of the record in pt-BR and fr", () => {
    const pt = createTranslator("pt-BR");
    const fr = createTranslator("fr");
    expect(plain(connectionCountWords(pt, 0, 19))).toBe("19 sugestões");
    expect(plain(connectionCountWords(pt, 1, 1))).toBe("1 conexão e 1 sugestão");
    expect(plain(connectionCountWords(pt, 1234, 1234))).toBe("1.234 conexões e 1.234 sugestões");
    expect(plain(connectionCountWords(fr, 0, 1))).toBe("1 suggestion");
    expect(plain(connectionCountWords(fr, 1234, 0))).toBe("1 234 connexions");
  });

  it("says decided only, suggested only or both, in pt-BR and en (T233 round 3b, ruling 2)", () => {
    const pt = createTranslator("pt-BR");
    const en = createTranslator("en");
    // Neither, decided only, suggested only, both; the singulars at 1.
    expect(plain(connectionCountWords(pt, 0, 0))).toBe("0 conexões");
    expect(plain(connectionCountWords(en, 0, 0))).toBe("0 connections");
    expect(plain(connectionCountWords(pt, 5, 0))).toBe("5 conexões");
    expect(plain(connectionCountWords(en, 1, 0))).toBe("1 connection");
    expect(plain(connectionCountWords(pt, 0, 14))).toBe("14 sugestões");
    expect(plain(connectionCountWords(en, 0, 1))).toBe("1 suggestion");
    expect(plain(connectionCountWords(pt, 5, 14))).toBe("5 conexões e 14 sugestões");
    expect(plain(connectionCountWords(en, 5, 14))).toBe("5 connections and 14 suggestions");
    expect(plain(connectionCountWords(pt, 1, 1))).toBe("1 conexão e 1 sugestão");
    expect(plain(connectionCountWords(en, 1, 1))).toBe("1 connection and 1 suggestion");
    // A suggestion is never counted under the word "connection".
    expect(plain(connectionCountWords(pt, 0, 14))).not.toMatch(/conex/u);
    expect(plain(connectionCountWords(en, 0, 14))).not.toMatch(/connection/u);
  });

  for (const language of ["pt-BR", "fr"] as const)
    it(`says the same words on every surface in ${language}`, () => {
      const t = createTranslator(language);
      const [applied] = sourceFixture().relations;
      const suggested = { ...applied!, state: "suggested" as const, band: "suggest" as const };
      for (const [connections, suggestions] of pairs) {
        const words = connectionCountWords(t, connections, suggestions);
        const parts = connectionCountParts(t, connections, suggestions);
        const counts = { relationCount: connections, suggestedCount: suggestions };
        // The topic page's rows.
        expect(connectionsLabel(t, counts)).toBe(words);
        // The context panel's topic rows and their heading (one neighbour: its sums are its own).
        const neighbour: TopicRelatedTopic = {
          id: "00000000-0000-4000-8000-000000000009",
          title: "T",
          ...counts
        };
        const context = topicConnections(t, [neighbour]);
        expect(context.rows[0]?.meta.join(" · ")).toBe(words);
        // The heading says the sums with their scope: the neighbours are other topics.
        expect(context.detail).toBe(
          t("contextPanel.connections.withOtherTopics", { values: { counts: words } })
        );
        // The note body's and the context panel's heading, from the read's totals.
        expect(
          connectionsDetail(t, [], {
            hasMore: true,
            total: connections + suggestions,
            suggested: suggestions
          })
        ).toBe(words);
        // The source's Conexões tab: its count, then the suggestions in the same words.
        const relations = [
          ...Array.from({ length: connections }, () => applied!),
          ...Array.from({ length: suggestions }, () => suggested)
        ];
        const tab = connectionsTabCount(t, relations);
        expect(tab.count).toBe(new Intl.NumberFormat(language).format(connections));
        expect(tab.aside).toBe(parts[1]);
      }
    });
});
