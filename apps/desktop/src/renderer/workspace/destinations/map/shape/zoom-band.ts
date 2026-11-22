import type { Translator } from "@app/i18n";

import { formatCount } from "../../../../components/viz";
import { isSingular } from "../../../../lib/plural";

/** Over this many topics, or under the wide tier, the Árvore opens at one area (design §5.2 hoist). */
export const arvoreHoistNodes = 300;
export const arvoreHoistWidth = 1180;

/**
 * The frame's one band (round 2, section 3): the level shown and what Esc does from it. `hoisted`
 * is the page's default over 300 topics or under 1180 px; `serverParent` names the level above a
 * zoom read; `originName` the topic the person came from (the whole tree's band).
 */
export function zoomBand(
  t: Translator,
  input: {
    name: string;
    hoisted: boolean;
    here: boolean;
    topics: number;
    atRoot: boolean;
    parentName: string;
    serverParent: string | null;
    originName: string | null;
  }
): { kind: "hoist" | "up" | "server" | "whole"; text: string; action: string } | null {
  if (input.hoisted) {
    const key =
      input.topics > arvoreHoistNodes
        ? input.here
          ? "map.shape.band.hoistHere"
          : "map.shape.band.hoistBusy"
        : input.here
          ? "map.shape.band.narrowHere"
          : "map.shape.band.narrowBusy";
    return {
      kind: "hoist",
      text: t(key, { values: { count: formatCount(t.locale, input.topics), name: input.name } }),
      action: t("map.shape.band.showWhole")
    };
  }
  if (!input.atRoot || input.serverParent !== null) {
    const parent = input.atRoot ? (input.serverParent ?? "") : input.parentName;
    return {
      kind: input.atRoot ? "server" : "up",
      text: t("map.shape.zoom.text", { values: { name: input.name, parent } }),
      action: t("map.shape.zoom.up", { values: { parent } })
    };
  }
  // The whole tree: no band row, a link on the kicker line (round 3, §1).
  if (input.originName !== null)
    return {
      kind: "whole",
      text: t("map.shape.band.back", { values: { name: input.originName } }),
      action: t("map.band.action")
    };
  return null;
}

/** "Todas as 18 linhas da árvore…", or of the branch opened alone (S7): the count with its root row. */
export function tableFooter(t: Translator, count: number, branch: string | null): string {
  const values = { count: formatCount(t.locale, count), name: branch ?? "" };
  const one = isSingular(t.locale, count);
  if (branch !== null)
    return t(one ? "map.shape.table.branchRowsOne" : "map.shape.table.branchRowsOther", {
      values
    });
  return t(one ? "map.shape.table.allRowsOne" : "map.shape.table.allRowsOther", { values });
}
