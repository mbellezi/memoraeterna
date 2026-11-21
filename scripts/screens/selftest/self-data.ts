/**
 * The self-test surface's dataset: the active fixture variant (read through `anyScreenVariant()`, so
 * any family is accepted and the read is reported) turned into dots, bars or lines, or a small
 * default dataset of its own when the run names no variant.
 */
import { anyScreenVariant } from "../../../apps/desktop/src/renderer/workspace/screen-variant";
import type { DensityFixture } from "../fixtures/density";
import type { DiffFixture } from "../fixtures/diff";
import type { NeighboursFixture } from "../fixtures/neighbours";
import type { RamoFixture } from "../fixtures/ramo";
import type { TreeFixture } from "../fixtures/tree";
import type { ScreenVariantPayload } from "../fixtures/variants";
import type { SelfData, SelfDot } from "./HarnessSelfTest";

const defaultDots: SelfDot[] = [
  { id: "d1", kind: "supports", band: "high", title: "Default note A" },
  { id: "d2", kind: "extends", band: "medium", title: "Default note B" },
  { id: "d3", kind: "dependsOn", band: "low", title: "Default note C" },
  { id: "d4", kind: "contradicts", band: "medium", title: "Default note D" }
];

export const emptyData: SelfData = { variant: null, family: "none", dots: [], bars: [], lines: [] };

export function selfData(): SelfData {
  const variant = anyScreenVariant() as ScreenVariantPayload | null;
  if (!variant) return { variant: null, family: "default", dots: defaultDots, bars: [], lines: [] };
  const base = { variant: variant.name, family: variant.family };
  switch (variant.family) {
    case "neighbours":
    case "panel": {
      const data = variant.data as NeighboursFixture;
      return {
        ...base,
        dots: data.neighbours.map((item) => ({
          id: item.id,
          kind: item.kind,
          // The self-test draws three bands; an unknown confidence stands on the lowest.
          band: item.band === "unknown" ? ("low" as const) : item.band,
          title: item.title
        })),
        bars: [],
        lines: []
      };
    }
    case "topics": {
      const data = variant.data as TreeFixture;
      return {
        ...base,
        dots: [],
        bars: [...data.areas]
          .sort((a, b) => b.notes - a.notes)
          .slice(0, 14)
          .map((area) => ({ name: area.name, value: area.notes })),
        lines: [
          `${data.nodeCount} nodes · ${data.noteCount} notes · +${data.growthCount} in 7 days`
        ]
      };
    }
    case "ramo": {
      const data = variant.data as RamoFixture;
      return {
        ...base,
        dots: [],
        bars: [],
        lines: [
          `${data.rowCount} rows · ${data.topicCount} topics`,
          ...data.root.children.slice(0, 12).map((node) => node.name || "direct notes")
        ]
      };
    }
    case "diff": {
      const data = variant.data as DiffFixture;
      return {
        ...base,
        dots: [],
        bars: [],
        lines: [
          `${data.before.length} before · ${data.after.length} after · ${data.movedNotes} moved`,
          ...data.after.map((block) => `${block.name} ${block.notes}`)
        ]
      };
    }
    default: {
      const data = variant.data as DensityFixture;
      return {
        ...base,
        dots: [],
        bars: [],
        lines: [
          `${data.total} notes · ${data.relations.length} relations · ${data.topics.length} topics`,
          ...data.topics.map((topic) => topic.name)
        ]
      };
    }
  }
}
