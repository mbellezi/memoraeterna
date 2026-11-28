import { formatCount } from "../../../../components/viz/headline";
import type { MeasureText } from "../../../../components/viz/font-metrics";
import type { Box } from "../../../../components/viz/label-board";
import { layoutTopicLabels, type TopicDiscMark } from "./branch-labels";
import { branchConfig } from "./branch-config";
import {
  fitTopicDiscs,
  type FittedTopicDisc,
  type TopicDisc,
  type TopicFitOptions,
  type TopicLink
} from "./topic-layout";

/**
 * The topic view's discs, planned with their names and counts (F6 T214 round 4, item 6): the discs
 * are fitted to the frame at the largest size at which every name has a clean place (beside its
 * disc, inside it, or at the end of a leader of at most `topicLeaderMax` px) clear of every other
 * disc, name and count. A frame too small for its topics shrinks the discs in steps, which spreads
 * them (the drawing keeps filling the frame), until none is left unplaced. Pure and deterministic.
 */

export interface TopicCount {
  text: string;
  x: number;
  y: number;
  box: Box;
  weight: number;
  a: string;
  b: string;
}

/** The counts that fit between the discs: the middle of the visible part of each line, not behind another disc. */
export function topicCountCandidates(
  discs: readonly FittedTopicDisc[],
  links: readonly TopicLink[],
  measure: MeasureText,
  locale: string
): TopicCount[] {
  const byId = new Map(discs.map((disc) => [disc.id, disc]));
  const out: TopicCount[] = [];
  for (const link of links) {
    const a = byId.get(link.a);
    const b = byId.get(link.b);
    if (!a || !b) continue;
    const run = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    if (run - a.r - b.r < branchConfig.countMinGapPx) continue;
    const text = formatCount(locale, link.weight);
    const wide = measure(text, { family: "ui", size: 12, weight: 500 }) + 8;
    const along = (a.r + (run - b.r)) / 2 / run;
    const x = a.x + (b.x - a.x) * along;
    const y = a.y + (b.y - a.y) * along;
    if (
      discs.some(
        (disc) => disc !== a && disc !== b && Math.hypot(disc.x - x, disc.y - y) < disc.r + 14
      )
    )
      continue;
    out.push({
      text,
      x,
      y,
      box: { x0: x - wide / 2 - 2, y0: y - 11, x1: x + wide / 2 + 2, y1: y + 11 },
      weight: link.weight,
      a: link.a,
      b: link.b
    });
  }
  return out;
}

/**
 * The counts shown: the thickest lines first, each kept only where its box touches no count already
 * kept (so "36" never sits on "58"); at rest the first `countsAtRest`, and a chosen disc adds its own.
 */
export function shownCounts(
  candidates: readonly TopicCount[],
  emphasisId: string | null
): TopicCount[] {
  const ordered = [...candidates].sort(
    (p, q) => q.weight - p.weight || (p.a + p.b < q.a + q.b ? -1 : 1)
  );
  const kept: TopicCount[] = [];
  const clear = (count: TopicCount) =>
    kept.every(
      (other) =>
        count.box.x1 + 2 <= other.box.x0 ||
        other.box.x1 + 2 <= count.box.x0 ||
        count.box.y1 + 2 <= other.box.y0 ||
        other.box.y1 + 2 <= count.box.y0
    );
  let rest = 0;
  for (const count of ordered) {
    const mine = emphasisId !== null && (count.a === emphasisId || count.b === emphasisId);
    if (!mine && rest >= branchConfig.countsAtRest) continue;
    if (!clear(count)) continue;
    kept.push(count);
    if (!mine) rest += 1;
  }
  return kept;
}

/** A box grown by `by` px on every side. */
export const grown = (box: Box, by: number): Box => ({
  x0: box.x0 - by,
  y0: box.y0 - by,
  x1: box.x1 + by,
  y1: box.y1 + by
});

/** The gap kept between a count and a name. */
export const topicNameGap = 4;

export interface TopicPlanInput {
  unit: readonly TopicDisc[];
  size: { width: number; height: number };
  links: readonly TopicLink[];
  measure: MeasureText;
  locale: string;
  /** What each disc's name says ("Prática de recuperação · 96 notas"). */
  text: (id: string) => string;
  /** Areas the names keep out of (the controls). */
  zones: readonly Box[];
  fit: Pick<TopicFitOptions, "maxShare" | "minPx" | "pad">;
}

export interface TopicPlan {
  discs: FittedTopicDisc[];
  /** The share of the biggest disc's full size the plan settled on (1 when the frame had room). */
  shrink: number;
  /** Every name has a clean place at this size. */
  clean: boolean;
  /** The counts on the lines are drawn: a frame that holds the names only without them drops them (the readout carries the list). */
  counts: boolean;
}

const shrinks = [1, 0.92, 0.84, 0.76, 0.68, 0.6, 0.52, 0.44, 0.38, 0.32, 0.27] as const;

export function planTopicDiscs(input: TopicPlanInput): TopicPlan {
  let last: TopicPlan | null = null;
  // The counts are the view's promise (the notes view's key sends the reader here for them; T233
  // round 4, Q4 item 4): the discs shrink with the counts kept first, and only a frame that holds the
  // names at no size with them drops them.
  for (const withCounts of [true, false])
    for (const shrink of shrinks) {
      const plan = planAt(input, shrink, withCounts);
      last = plan;
      if (plan.clean) return plan;
    }
  return last!;
}

function planAt(input: TopicPlanInput, shrink: number, withCounts: boolean): TopicPlan {
  const discs = fitTopicDiscs(input.unit, input.size, {
    ...input.fit,
    maxShare: input.fit.maxShare * shrink
  });
  const counts = shownCounts(
    topicCountCandidates(discs, input.links, input.measure, input.locale),
    null
  );
  const marks: TopicDiscMark[] = discs.map((disc) => ({
    id: disc.id,
    text: input.text(disc.id),
    x: disc.x,
    y: disc.y,
    r: disc.r
  }));
  const result = layoutTopicLabels({
    ...input.size,
    locale: input.locale,
    measure: input.measure,
    discs: marks,
    probe: true,
    zones: [
      ...input.zones,
      ...(withCounts ? counts.map((count) => grown(count.box, topicNameGap)) : [])
    ]
  });
  return { discs, shrink, clean: result.harmed.length === 0, counts: withCounts };
}
