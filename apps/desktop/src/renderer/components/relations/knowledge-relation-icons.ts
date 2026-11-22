import {
  AtSign,
  CircleDot,
  Check,
  EqualApproximately,
  GitBranchPlus,
  GitCompareArrows,
  Lightbulb,
  Link2,
  Workflow
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { MessageKey, Translator } from "@app/i18n";

import { relationTypeView } from "../../lib/relation-stance";
import { relationKindTokenName } from "../graph/graph-tokens";

const atomicRelationMessageKeys: Readonly<Record<string, MessageKey>> = {
  supports: "knowledge.relations.types.supports",
  contrasts: "knowledge.relations.types.contrasts",
  extends: "knowledge.relations.types.extends",
  similar_to: "knowledge.relations.types.similar_to",
  depends_on: "knowledge.relations.types.depends_on",
  clarifies: "knowledge.relations.types.clarifies",
  mentions: "knowledge.relations.types.mentions",
  related: "knowledge.relations.types.related",
  // The write vocabulary of relations v2 (F3 D10), which promoted source relations use.
  contradicts: "knowledge.relations.types.contradicts",
  example_of: "knowledge.relations.types.example_of",
  same_as: "knowledge.relations.types.same_as"
};

const atomicRelationLegend = [
  { type: "supports", icon: Check },
  { type: "contrasts", icon: GitCompareArrows },
  { type: "extends", icon: GitBranchPlus },
  { type: "similar_to", icon: EqualApproximately },
  { type: "depends_on", icon: Workflow },
  { type: "clarifies", icon: Lightbulb },
  { type: "mentions", icon: AtSign },
  { type: "related", icon: Link2 }
] as const;

/**
 * The hue of a relation type's mark: its stance's token (`--stance-*`, F6 D6) as `var(...)`, like every other kind
 * mark, so the theme decides the value. A type with no stance of its own and an unknown one read as `related`,
 * the neutral one; the icon, not the hue, tells the types of one stance apart.
 */
export function atomicRelationColor(type: string | null): string {
  return `var(${relationKindTokenName(relationTypeView(type ?? "").stance)})`;
}

export function atomicRelationIcon(type: string | null): LucideIcon {
  return atomicRelationLegend.find((item) => item.type === type)?.icon ?? CircleDot;
}

export function formatEdgeLabel(label: string, t: Translator): string {
  if (label === "shared_entity") return t("sourceRelations.edgeSharedEntity");
  if (label === "semantic_relation") return t("sourceRelations.edgeSemanticRelation");
  const atomicRelationKey = atomicRelationMessageKeys[label];
  if (atomicRelationKey) return t(atomicRelationKey);
  return label.replaceAll("_", " ");
}
