import { describe, expect, it } from "vitest";
import { createTranslator } from "@app/i18n";

import { tableMeasure } from "../../../../components/viz/font-metrics";
import { boxesOverlap, distanceToBox } from "../../../../components/viz/label-board";
import { toBranchResult, densityScopeId, type DensityInput } from "./__fixtures__/density-fixtures";
import { branchConfig } from "./branch-config";
import { buildBranchModel } from "./branch-model";
import { layoutTopicLabels, topicLeaderMax, topicOwnership } from "./branch-labels";
import { layoutTopics, type TopicInput, type TopicLink } from "./topic-layout";
import {
  grown,
  planTopicDiscs,
  shownCounts,
  topicCountCandidates,
  topicNameGap
} from "./topic-plan";

/** The names of the density fixtures' topics: as long as the real ones. */
const names = [
  "Prática de recuperação",
  "Modelos da curva do esquecimento",
  "Sono e consolidação",
  "Repetição espaçada",
  "Memória de trabalho",
  "Linguagem e memória",
  "Procedimentos experimentais",
  "Esquecimento adaptativo"
];

function random(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function topics(seed: number, count: number): { topics: TopicInput[]; links: TopicLink[] } {
  const next = random(seed * 31 + count);
  const list = Array.from({ length: count }, (_, index) => ({
    id: `t${String(index).padStart(2, "0")}`,
    notes: 8 + Math.floor(next() ** 2 * 100)
  }));
  const links: TopicLink[] = [];
  for (let a = 0; a < count; a += 1)
    for (let b = a + 1; b < count; b += 1)
      if (next() < 0.7)
        links.push({ a: list[a]!.id, b: list[b]!.id, weight: 1 + Math.floor(next() * 60) });
  return { topics: list, links };
}

/**
 * The real frames of the topic view: the lens at 1440 and at 960 (disclosure closed and open), and
 * the Map page at 960. Zero cases, not "under 1 %" (round 4, item 6).
 */
const frames = [
  { width: 892, height: 465 },
  { width: 892, height: 532 },
  { width: 540, height: 450 },
  { width: 540, height: 395 },
  { width: 540, height: 355 }
] as const;
const controls = (width: number) => [
  { x0: width - 48, y0: 0, x1: width, y1: 150 },
  { x0: 0, y0: 0, x1: 200, y1: 48 }
];

/** What the plan promises of one frame, as expectations (zero cases, never "under 1 %"). */
function check(
  where: string,
  size: { width: number; height: number },
  list: readonly TopicInput[],
  links: readonly TopicLink[],
  text: (id: string) => string
) {
  const plan = planTopicDiscs({
    unit: layoutTopics(list, links),
    size,
    links,
    measure: tableMeasure,
    locale: "pt-BR",
    text,
    zones: controls(size.width),
    fit: {
      maxShare: branchConfig.disc.maxShare,
      minPx: branchConfig.disc.minPx,
      pad: branchConfig.topicsPadding
    }
  });
  expect(plan.clean, `${where}: no clean plan (shrink ${plan.shrink})`).toBe(true);
  const counts = plan.counts
    ? shownCounts(topicCountCandidates(plan.discs, links, tableMeasure, "pt-BR"), null)
    : [];
  const result = layoutTopicLabels({
    ...size,
    locale: "pt-BR",
    measure: tableMeasure,
    discs: plan.discs.map((disc) => ({
      id: disc.id,
      text: text(disc.id),
      x: disc.x,
      y: disc.y,
      r: disc.r
    })),
    zones: [...controls(size.width), ...counts.map((c) => grown(c.box, topicNameGap))]
  });
  expect(result.harmed, where).toEqual([]);
  expect(result.placed.length, where).toBe(list.length);
  for (const label of result.placed) {
    const own = plan.discs.find((disc) => disc.id === label.id)!;
    const reach = distanceToBox(own, label.box) - own.r;
    expect(
      reach,
      `${where}: ${label.id} is ${reach.toFixed(0)} px from its disc`
    ).toBeLessThanOrEqual(topicLeaderMax + 1);
    for (const other of plan.discs)
      if (other.id !== label.id) {
        // Not over any disc but its own, and its own the nearest by the margin.
        expect(
          distanceToBox(other, label.box) - other.r,
          `${where}: ${label.id} over the disc ${other.id}`
        ).toBeGreaterThanOrEqual(-0.5);
        if (reach > 0)
          expect(
            reach * topicOwnership,
            `${where}: ${label.id} is as near ${other.id} as its own disc`
          ).toBeLessThanOrEqual(distanceToBox(other, label.box) - other.r + 1e-6);
      }
    expect(label.text.cut, `${where}: ${label.id} is cut`).toBe(false);
    for (const count of counts)
      expect(
        boxesOverlap(label.box, grown(count.box, topicNameGap - 1), 0),
        `${where}: ${label.id} touches the count ${count.text}`
      ).toBe(false);
  }
  for (let i = 0; i < counts.length; i += 1)
    for (let j = i + 1; j < counts.length; j += 1)
      expect(
        boxesOverlap(counts[i]!.box, counts[j]!.box, 0),
        `${where}: the counts ${counts[i]!.text} and ${counts[j]!.text} touch`
      ).toBe(false);
  for (let i = 0; i < result.placed.length; i += 1)
    for (let j = i + 1; j < result.placed.length; j += 1)
      expect(
        boxesOverlap(result.placed[i]!.box, result.placed[j]!.box, 0),
        `${where}: ${result.placed[i]!.id} and ${result.placed[j]!.id}`
      ).toBe(false);
}

const generator = new URL(
  "../../../../../../../../scripts/screens/fixtures/density.ts",
  import.meta.url
).pathname;

describe("the topic view's plan holds at every real frame (round 4, item 6)", () => {
  // The density fixtures' own topics, at the real frames of the lens and the Map page: zero cases.
  for (const variant of ["density-100", "density-1000"])
    for (const size of frames)
      it(`${variant} at ${size.width}x${size.height}: every name touches its own disc or hangs from a leader of at most ${topicLeaderMax} px, whole, over no other disc, name or count`, async () => {
        const module = (await import(/* @vite-ignore */ generator)) as {
          buildDensity: (variant: string, language: string) => DensityInput;
        };
        const { result } = toBranchResult(module.buildDensity(variant, "pt-BR"), "pt-BR");
        const model = buildBranchModel(result, {
          scope: { kind: "topic", id: densityScopeId },
          colourDepth: 1,
          t: createTranslator("pt-BR")
        });
        const group = (id: string) => model.groups.find((entry) => entry.id === id)!;
        check(
          `${variant} ${size.width}x${size.height}`,
          size,
          model.groups.map((entry) => ({ id: entry.id, notes: entry.notes })),
          model.superEdges.map((edge) => ({ a: edge.a, b: edge.b, weight: edge.weight })),
          (id) => `${group(id).legendLabel} · ${group(id).notes} notas`
        );
      }, 60_000);

  // Random layouts with 5 and 8 topics, as long-named as the real ones. At 540x355 with 8 topics one
  // layout in thirty has no room for eight whole names within a leader's reach of their discs: that
  // frame is allowed one such layout, every other frame none.
  for (const count of [5, 8])
    for (const size of frames)
      it(`${count} random topics at ${size.width}x${size.height}: the same promises`, () => {
        let unplanned = 0;
        for (let seed = 1; seed <= 30; seed += 1) {
          const { topics: list, links } = topics(seed, count);
          const text = (id: string) =>
            `${names[Number(id.slice(1)) % names.length]} · ${list.find((topic) => topic.id === id)!.notes} notas`;
          try {
            check(`seed ${seed}`, size, list, links, text);
          } catch (error) {
            if (!(count === 8 && size.height === 355)) throw error;
            unplanned += 1;
          }
        }
        expect(unplanned).toBeLessThanOrEqual(1);
      }, 120_000);
});
