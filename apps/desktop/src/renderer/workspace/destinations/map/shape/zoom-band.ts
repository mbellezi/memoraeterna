import type { MessageKey, Translator } from "@app/i18n";

import { translateWithoutEsc } from "./esc-hint";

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
  },
  /** In the full window: the sentences without their Esc hint (the layer's exit says it). */
  withoutHint = false
): { kind: "hoist" | "up" | "server" | "whole"; text: string; action: string } | null {
  const say = (key: MessageKey, values: Record<string, string | number>) =>
    withoutHint ? translateWithoutEsc(t, key, values) : t(key, { values });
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
      text: say(key, { count: formatCount(t.locale, input.topics), name: input.name }),
      action: t("map.shape.band.showWhole")
    };
  }
  if (!input.atRoot || input.serverParent !== null) {
    const parent = input.atRoot ? (input.serverParent ?? "") : input.parentName;
    return {
      kind: input.atRoot ? "server" : "up",
      text: say("map.shape.zoom.text", { name: input.name, parent }),
      action: t("map.shape.zoom.up", { values: { parent } })
    };
  }
  // The whole tree: no band row, a link on the kicker line (round 3, §1).
  if (input.originName !== null)
    return {
      kind: "whole",
      text: say("map.shape.band.back", { name: input.originName }),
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
