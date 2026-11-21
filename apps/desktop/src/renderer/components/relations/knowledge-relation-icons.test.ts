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
  it("give every canonical relation type its own colour and icon, and an unknown one a neutral mark", () => {
    expect(new Set(types.map(atomicRelationColor))).toHaveLength(types.length);
    expect(new Set(types.map(atomicRelationIcon))).toHaveLength(types.length);
    expect(types.map(atomicRelationIcon)).not.toContain(CircleDot);
    expect(atomicRelationColor("unknown")).toBe("#cbd5e1");
    expect(atomicRelationColor(null)).toBe("#cbd5e1");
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
