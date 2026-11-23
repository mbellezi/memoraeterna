import { createTranslator } from "@app/i18n";
import { CircleDot } from "lucide-react";
import { describe, expect, it } from "vitest";

import {
  atomicRelationColor,
  atomicRelationIcon,
  formatEdgeLabel
} from "./knowledge-relation-icons";

const types = [
  "supports",
  "contrasts",
  "extends",
  "similar_to",
  "depends_on",
  "clarifies",
  "mentions",
  "related"
];

describe("the relation marks of the source relations list", () => {
  it("give every canonical relation type its own icon, a stance token for its hue (never a colour value), and an unknown one a neutral mark", () => {
    expect(new Set(types.map(atomicRelationIcon))).toHaveLength(types.length);
    expect(types.map(atomicRelationIcon)).not.toContain(CircleDot);
    expect(Object.fromEntries(types.map((type) => [type, atomicRelationColor(type)]))).toEqual({
      supports: "var(--stance-supports)",
      contrasts: "var(--stance-contradicts)",
      extends: "var(--stance-extends)",
      similar_to: "var(--stance-related)",
      depends_on: "var(--stance-depends-on)",
      clarifies: "var(--stance-related)",
      mentions: "var(--stance-related)",
      related: "var(--stance-related)"
    });
    expect(atomicRelationColor("example_of")).toBe("var(--stance-example-of)");
    expect(atomicRelationColor("unknown")).toBe("var(--stance-related)");
    expect(atomicRelationColor(null)).toBe("var(--stance-related)");
    expect(atomicRelationIcon("unknown")).toBe(CircleDot);
  });

  it("name a relation in the interface language and never show a raw key", () => {
    const t = createTranslator("en");
    expect(formatEdgeLabel("supports", t)).toBe(t("knowledge.relations.types.supports"));
    expect(formatEdgeLabel("same_as", t)).toBe(t("knowledge.relations.types.same_as"));
    expect(formatEdgeLabel("shared_entity", t)).toBe(t("sourceRelations.edgeSharedEntity"));
    expect(formatEdgeLabel("semantic_relation", t)).toBe(t("sourceRelations.edgeSemanticRelation"));
    expect(formatEdgeLabel("cited_by_author", t)).toBe("cited by author");
    for (const type of [...types, "shared_entity", "semantic_relation"])
      expect(formatEdgeLabel(type, t)).not.toMatch(/\.|_/u);
  });
});
