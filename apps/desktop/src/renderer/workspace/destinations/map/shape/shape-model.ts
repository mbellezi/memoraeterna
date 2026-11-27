import type {
  TopicChangeSet,
  TopicChangeSetSummary,
  TopicHealth,
  TopicManagement,
  TopicShapeNode,
  TopicShapeWarning
} from "@app/domain";
import type { MessageKey, Translator } from "@app/i18n";

import { graphTopicTokenName } from "../../../../components/graph/graph-tokens";
import { countLabel, type HealthTone } from "../../../../components/topic-page/topic-page-model";
import { countPhrase, formatCount, sentenceCase } from "../../../../components/viz";
import { isSingular } from "../../../../lib/plural";
import { cellTrail, topicCellKey, type IcicleCell, type IcicleLayout } from "./icicle-layout";
import {
  arvPath,
  cellStepOf,
  countTopicsBelow,
  stripSegments,
  topicKey,
  type ArvLayout,
  type ArvNode,
  type ArvPart,
  type ArvWords,
  type CellStep
} from "./map-icicle";
import { cumulativeNotes, growthText, subtreeDaily } from "./shape-growth";

/**
 * The decisions of the Shape view that need no renderer: what it calls things, how it counts and
 * formats, and which sentence each warning and change gets. The view only shows the result.
 */

const number = (t: Translator, value: number): string =>
  new Intl.NumberFormat(t.locale).format(value);

/** A topic as the person reads it: its name, "Topics" for the root of the tree, "Unnamed topic" otherwise. */
export function nodeName(
  t: Translator,
  node: { title: string | null; parentId: string | null },
  wholeTree: boolean
): string {
  if (node.title !== null) return node.title;
  return wholeTree && node.parentId === null
    ? t("topics.navigator.topics")
    : t("topics.page.unnamed");
}

/**
 * A block or row as the Map names it. The root of the whole tree is "Árvore inteira", never
 * "Tópicos", which reads as the chart's column of that name or as a topic one could open (gate U2).
 */
export function cellName(t: Translator, cell: IcicleCell, wholeTree: boolean): string {
  if (cell.kind === "unsorted") return t("topics.navigator.unsorted");
  if (wholeTree && cell.kind === "topic" && cell.parentKey === null)
    return t("map.selected.wholeTree");
  return cell.node ? nodeName(t, cell.node, wholeTree) : "";
}

export const shapeHealth = {
  good: { key: "topics.shape.health.good", tone: "success" },
  attention: { key: "topics.shape.health.attention", tone: "warning" },
  violation: { key: "topics.shape.health.violation", tone: "danger" }
} as const satisfies Record<TopicHealth, { key: MessageKey; tone: HealthTone }>;

/** "161", "1,9%": the numbers of the summary, in the interface language. */
export const itemsText = (t: Translator, count: number): string => countLabel(t, "items", count);

export function shareText(t: Translator, share: number): string {
  return new Intl.NumberFormat(t.locale, { style: "percent", maximumFractionDigits: 1 }).format(
    share
  );
}

export function depthText(t: Translator, depth: number): string {
  return new Intl.NumberFormat(t.locale, {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1
  }).format(depth);
}

export function coherenceText(t: Translator, coherence: number | null): string {
  if (coherence === null) return "—";
  return new Intl.NumberFormat(t.locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  }).format(coherence);
}

/** "Tamanho e saúde da árvore: 412 notas em 38 tópicos". */
export function mapDescription(t: Translator, items: number, topics: number): string {
  const topicsText =
    topics === 1
      ? t("map.count.topicsOne")
      : t("map.count.topics", { values: { count: number(t, topics) } });
  return t("map.shape.description", {
    values: { notes: countLabel(t, "items", items), topics: topicsText }
  });
}

/** "+8" new items this week; nothing new reads "0". */
export function weekText(t: Translator, count: number): string {
  return count > 0 ? `+${number(t, count)}` : number(t, 0);
}

export function timeText(t: Translator, iso: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "";
  return new Intl.DateTimeFormat(t.locale, { timeStyle: "short" }).format(at);
}

export function warningsValue(t: Translator, soft: number, hard: number): string {
  return t("topics.shape.summary.warningsValue", {
    values: { soft: number(t, soft), hard: number(t, hard) }
  });
}

/** The accessible name of a block: what it is, how much it holds, where it sits and its health. */
export function cellLabel(
  t: Translator,
  cell: IcicleCell,
  wholeTree: boolean,
  levelOffset: number
): string {
  const values = {
    title: cellName(t, cell, wholeTree),
    items: itemsText(t, cell.value),
    level: cell.row + levelOffset
  };
  if (!cell.node) return t("topics.shape.chart.cellPlain", { values });
  return t("topics.shape.chart.cell", {
    values: { ...values, health: t(shapeHealth[cell.node.health].key).toLocaleLowerCase(t.locale) }
  });
}

export function managementMark(t: Translator, management: TopicManagement): string | null {
  if (management === "pinned") return t("topics.navigator.marks.pinned");
  if (management === "human") return t("topics.navigator.marks.createdByYou");
  return null;
}

/** The block to show as selected: the one asked for when it is still there, otherwise the root. */
export function resolveSelection(
  layout: IcicleLayout,
  selectedKey: string | null,
  preferredKey: string | null = null
): string | null {
  if (selectedKey !== null && layout.byKey.has(selectedKey)) return selectedKey;
  if (preferredKey !== null && layout.byKey.has(preferredKey)) return preferredKey;
  return layout.rootKey;
}

/**
 * The block shown as selected before the person picks one: the topic they came from when they came
 * from an object, else the first topic that needs attention (the largest, as the chart sorts), else
 * nothing (the view then shows the whole tree).
 */
export function defaultSelection(layout: IcicleLayout, originKey: string | null): string | null {
  if (originKey !== null && layout.byKey.has(originKey)) return originKey;
  const needs = layout.order.find((key) => {
    const cell = layout.byKey.get(key);
    return (
      cell?.kind === "topic" && cell.row > 0 && cell.node !== null && cell.node.health !== "good"
    );
  });
  return needs ?? null;
}

// ---------------------------------------------------------------------------
// The selected block

export interface PanelModel {
  key: string;
  kind: "topic" | "unsorted";
  topicId: string;
  title: string;
  /** Names of the blocks above this one in the chart, the top first. */
  trail: string[];
  items: number;
  level: number;
  childrenText: string;
  /** Subtopics and direct notes, for the line "7 subtópicos diretos". */
  subtopics: number;
  /** New items in this topic and under it over the last days (`cellGrowth`); null until read. */
  growth: number | null;
  growthText: string;
  coherenceText: string;
  health: TopicHealth | null;
  mark: string | null;
  /** The chart can start at this topic: it has subtopics and is not what the chart starts at. */
  canZoom: boolean;
  /** The root of the whole tree: no topic to open and nothing to zoom into. */
  wholeTree: boolean;
}

/**
 * The new items of a block over the last days ("7 dias"): a topic's count is its subtree's (the
 * sums `subtreeGrowth` made). "Sem lugar" (the items placed directly on the root) has the root's
 * own: the root's count less its subtopics'. New items count where they live now
 * (`topicNewItemsSql`), so with that row the column adds up like "Notas": the whole tree's "+N" is
 * the sum of the rows directly below it. Undefined until the history is read.
 */
export function cellGrowth(
  layout: IcicleLayout,
  cell: IcicleCell,
  growth: ReadonlyMap<string, number> | null
): number | undefined {
  if (!growth) return undefined;
  if (cell.node) return growth.get(cell.node.id);
  if (cell.kind !== "unsorted") return undefined;
  const whole = growth.get(cell.topicId);
  if (whole === undefined) return undefined;
  const parent = cell.parentKey === null ? undefined : layout.byKey.get(cell.parentKey);
  let below = 0;
  for (const key of parent?.childKeys ?? []) {
    const child = layout.byKey.get(key)?.node;
    if (child) below += growth.get(child.id) ?? 0;
  }
  return Math.max(0, whole - below);
}

export function panelModel(
  t: Translator,
  layout: IcicleLayout,
  key: string,
  wholeTree: boolean,
  levelOffset: number,
  growth: ReadonlyMap<string, number> | null = null
): PanelModel | null {
  const cell = layout.byKey.get(key);
  if (!cell || (cell.kind !== "topic" && cell.kind !== "unsorted")) return null;
  const trail = cellTrail(layout, key)
    .slice(0, -1)
    .map((above) => cellName(t, above, wholeTree));
  const base = {
    key,
    topicId: cell.topicId,
    title: cellName(t, cell, wholeTree),
    trail,
    items: cell.value,
    level: cell.row + levelOffset
  };
  const node = cell.node;
  if (!node) {
    const own = cellGrowth(layout, cell, growth);
    return {
      ...base,
      kind: "unsorted",
      childrenText: "—",
      subtopics: 0,
      growth: own ?? null,
      growthText: growthText(t, own),
      coherenceText: "—",
      health: null,
      mark: null,
      canZoom: false,
      wholeTree: false
    };
  }
  return {
    ...base,
    kind: "topic",
    childrenText: childrenText(t, node.children, node.directItems),
    subtopics: node.children,
    growth: growth?.get(node.id) ?? null,
    growthText: growthText(t, growth?.get(node.id)),
    coherenceText: coherenceText(t, node.coherence),
    health: node.health,
    mark: managementMark(t, node.management),
    canZoom: node.children > 0 && cell.row > 0,
    wholeTree: wholeTree && cell.parentKey === null
  };
}

/** "2 + 6 direct": subtopics and the items placed directly in the topic. */
export function childrenText(t: Translator, subtopics: number, direct: number): string {
  if (subtopics > 0 && direct > 0)
    return t("topics.shape.panel.childrenMixed", {
      values: { subtopics: number(t, subtopics), direct: number(t, direct) }
    });
  if (subtopics === 0 && direct > 0)
    return t("topics.shape.panel.childrenDirect", { values: { direct: number(t, direct) } });
  return number(t, subtopics);
}

// ---------------------------------------------------------------------------
// The table alternative

export interface TableRow {
  key: string;
  kind: "topic" | "unsorted";
  topicId: string;
  /** The level in the tree. */
  level: number;
  name: string;
  items: number;
  direct: number | null;
  subtopics: number | null;
  /** New items in the topic and under it over the last days ("+8"; "—" until read). */
  growth: string;
  coherence: string;
  health: TopicHealth | null;
  mark: string | null;
}

/** One row per selectable block, in the order of the chart from the left. */
export function tableRows(
  t: Translator,
  layout: IcicleLayout,
  wholeTree: boolean,
  levelOffset: number,
  growth: ReadonlyMap<string, number> | null = null
): TableRow[] {
  const rows: TableRow[] = [];
  for (const key of layout.order) {
    const cell = layout.byKey.get(key);
    if (!cell || (cell.kind !== "topic" && cell.kind !== "unsorted")) continue;
    const node = cell.node;
    rows.push({
      key,
      kind: cell.kind,
      topicId: cell.topicId,
      level: cell.row + levelOffset,
      name: cellName(t, cell, wholeTree),
      items: cell.value,
      direct: node ? node.directItems : null,
      subtopics: node ? node.children : null,
      growth: growthText(t, cellGrowth(layout, cell, growth)),
      coherence: node ? coherenceText(t, node.coherence) : "—",
      health: node ? node.health : null,
      mark: node ? managementMark(t, node.management) : null
    });
  }
  return rows;
}

/** Rows shown at first and added by "Show more topics". */
export const tablePageSize = 200;

/**
 * The topic a row of the previous-panel table opens beside it (design record §8, rule 1). The
 * "Unsorted" row holds no topic of its own (its inspector offers no "Open"), so it opens nothing.
 */
export function topicOfRow(rows: readonly TableRow[], key: string): string | null {
  const row = rows.find((candidate) => candidate.key === key);
  return row?.kind === "topic" ? row.topicId : null;
}

// ---------------------------------------------------------------------------
// Warnings and proposals

const reasonKeys = {
  "single-child": "topics.shape.warnings.reasons.singleChild",
  "fan-out-outside-range": "topics.shape.warnings.reasons.fanOutOutside",
  "fan-out-above-hard-max": "topics.shape.warnings.reasons.fanOutAbove",
  "leaf-size-outside-range": "topics.shape.warnings.reasons.leafOutside",
  "leaf-above-hard-max": "topics.shape.warnings.reasons.leafAbove",
  "depth-above-target": "topics.shape.warnings.reasons.depthAbove",
  "depth-above-cap": "topics.shape.warnings.reasons.depthCap",
  "coherence-below-floor": "topics.shape.warnings.reasons.coherence",
  "duplicate-sibling-title": "topics.shape.warnings.reasons.duplicateTitle"
} as const satisfies Record<string, MessageKey>;

const pendingKeys = {
  rebalance: "topics.shape.warnings.pending.rebalance",
  areas: "topics.shape.warnings.pending.areas",
  rebuild: "topics.shape.warnings.pending.rebuild"
} as const satisfies Record<string, MessageKey>;

const riskKeys = {
  high: "topics.shape.warnings.risk.high",
  medium: "topics.shape.warnings.risk.medium",
  low: "topics.shape.warnings.risk.low"
} as const satisfies Record<string, MessageKey>;

export interface WarningView {
  /** A stable key for the list. */
  id: string;
  tone: "warning" | "danger";
  /**
   * The topic the warning is about: its name and the block that name selects (null for a topic
   * below the levels the chart shows). Null when the warning is about no topic in particular.
   */
  subject: { name: string; cellKey: string | null } | null;
  text: string;
  /** The topic is protected (yours or pinned), so the app only reports the problem. */
  awaiting: boolean;
  /** A proposal that waits for the person's decision. */
  proposal: { changeSetId: string; riskLabel: string | null } | null;
}

const asKnown = <T extends Record<string, MessageKey>>(map: T, key: unknown): keyof T | null =>
  typeof key === "string" && Object.hasOwn(map, key) ? (key as keyof T) : null;

export function reasonText(t: Translator, warning: TopicShapeWarning): string {
  const known = asKnown(reasonKeys, warning.code);
  if (known === null)
    return t(
      warning.params.severity === "hard"
        ? "topics.shape.warnings.reasons.structure"
        : "topics.shape.warnings.reasons.other"
    );
  const value = warning.params.value;
  const shown =
    typeof value !== "number" || !Number.isFinite(value)
      ? ""
      : known === "coherence-below-floor"
        ? coherenceText(t, value)
        : number(t, Math.round(value));
  return t(reasonKeys[known], { values: { value: shown } });
}

function proposalText(t: Translator, warning: TopicShapeWarning): string {
  const origin = asKnown(pendingKeys, warning.params.origin);
  return t(origin === null ? "topics.shape.warnings.pending.other" : pendingKeys[origin]);
}

/** The warnings of the tree, proposals first (the server orders them), as sentences. */
export function warningViews(
  t: Translator,
  warnings: readonly TopicShapeWarning[],
  layout: IcicleLayout,
  wholeTree: boolean
): WarningView[] {
  return warnings.map((warning, index) => {
    const cell =
      warning.topicId === null ? undefined : layout.byKey.get(topicCellKey(warning.topicId));
    const proposal = warning.pendingReview && warning.changeSetId !== null;
    const risk = asKnown(riskKeys, warning.params.risk);
    return {
      id: `${warning.changeSetId ?? warning.topicId ?? "tree"}:${warning.code}:${index}`,
      tone: !proposal && warning.params.severity === "hard" ? "danger" : "warning",
      subject:
        warning.topicId === null
          ? null
          : cell
            ? { name: cellName(t, cell, wholeTree), cellKey: cell.key }
            : { name: t("topics.shape.warnings.deeper"), cellKey: null },
      text: proposal ? proposalText(t, warning) : reasonText(t, warning),
      awaiting: !proposal && warning.params.awaitingApproval === true,
      proposal:
        proposal && warning.changeSetId !== null
          ? {
              changeSetId: warning.changeSetId,
              riskLabel: risk === null ? null : t(riskKeys[risk])
            }
          : null
    };
  });
}

// ---------------------------------------------------------------------------
// What changed today

const changeKeys = {
  build: "topics.shape.changed.titles.build",
  rebalance: "topics.shape.changed.titles.rebalance",
  audit: "topics.shape.changed.titles.audit",
  areas: "topics.shape.changed.titles.areas",
  naming: "topics.shape.changed.titles.naming",
  human: "topics.shape.changed.titles.human",
  rebuild: "topics.shape.changed.titles.rebuild"
} as const satisfies Record<string, MessageKey>;

function positiveCount(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : null;
}

/** The sentence of a change of today. A change this view does not know reads as a plain change. */
export function changeText(t: Translator, change: TopicChangeSetSummary): string {
  const origin = asKnown(changeKeys, change.origin);
  if (origin === null) return t("topics.shape.changed.titles.other");
  if (origin === "rebalance") {
    const items = positiveCount(change.titleParams.items);
    if (items !== null)
      return items === 1
        ? t("topics.shape.changed.titles.rebalanceItemsOne")
        : t("topics.shape.changed.titles.rebalanceItems", { values: { count: number(t, items) } });
  }
  if (origin === "naming") {
    const topics = positiveCount(change.titleParams.topics);
    if (topics !== null)
      return topics === 1
        ? t("topics.shape.changed.titles.namingCountOne")
        : t("topics.shape.changed.titles.namingCount", { values: { count: number(t, topics) } });
  }
  return t(changeKeys[origin]);
}

// ---------------------------------------------------------------------------
// Before and after

export interface CompareLine {
  key: string;
  text: string;
}

export interface CompareView {
  before: CompareLine[];
  after: CompareLine[];
  /** The change-set touched more than the two sides list. */
  partial: boolean;
}

/** The two sides of a change-set as lines of text: topics under their parents, then items in their topics. */
export function compareView(t: Translator, changeSet: TopicChangeSet): CompareView {
  const name = (title: string | null): string => title ?? t("topics.page.unnamed");
  const side = (part: TopicChangeSet["before"]): CompareLine[] => [
    ...part.topics.map((topic) => ({
      key: `topic:${topic.id}`,
      text:
        topic.parentTitle === null
          ? name(topic.title)
          : t("topics.shape.compare.topic", {
              values: { title: name(topic.title), parent: topic.parentTitle }
            })
    })),
    ...part.items.map((item) => ({
      key: `${item.kind}:${item.id}`,
      text:
        item.topicId === null
          ? item.title
          : t("topics.shape.compare.item", {
              values: { title: item.title, topic: name(item.topicTitle) }
            })
    }))
  ];
  return {
    before: side(changeSet.before),
    after: side(changeSet.after),
    partial: changeSet.truncated
  };
}

// ---------------------------------------------------------------------------
// The Árvore (F6 D9, design §5.2): words, kicker, headline, key and readouts

/** The words the Árvore's parts say, in the interface language. */
export function arvWords(t: Translator): ArvWords {
  const count = (n: number) => formatCount(t.locale, n);
  return {
    locale: t.locale,
    number: count,
    notes: (n) => countPhrase(t, "notes", n),
    fold: (n, childDepth) =>
      childDepth <= 2 ? countPhrase(t, "topics", n) : countPhrase(t, "subtopics", n),
    andMore: (n) => countPhrase(t, "andMore", n),
    direct: (n) => t("map.shape.direct", { values: { count: count(n) } }),
    unsorted: (n) => t("map.shape.unsorted", { values: { count: count(n) } }),
    plusGroup: (n) => t("map.shape.plusGroup", { values: { count: count(n) } }),
    here: t("map.chart.here"),
    among: (name) => t("map.shape.among", { values: { name } })
  };
}

const topicsOf = (node: ArvNode): ArvNode[] =>
  node.children.filter((child) => child.kind === "topic");

/**
 * The topics under a node by level (`arvLevel`): the areas, the topics (the second level and the
 * first-level topics that hold none) and the subtopics.
 */
export function levelCounts(root: ArvNode): { areas: number; topics: number; subtopics: number } {
  const counts = { areas: 0, topics: 0, subtopics: 0 };
  const walk = (node: ArvNode) => {
    for (const child of node.children) {
      if (child.kind !== "topic") continue;
      const level = arvLevel(child);
      if (level === "area") counts.areas += 1;
      else if (level === "topic") counts.topics += 1;
      else counts.subtopics += 1;
      walk(child);
    }
  };
  walk(root);
  return counts;
}

/**
 * Every topic under a node, at every level (areas, topics and subtopics): what "N tópicos" counts
 * wherever a number stands beside the word, as Home's "72 notas em 8 tópicos" (T233 V2 round 2).
 */
export function topicTotal(root: ArvNode): number {
  const { areas, topics, subtopics } = levelCounts(root);
  return areas + topics + subtopics;
}

/** "Árvore · 412 notas · 30 tópicos · +25 em 7 dias" (a branch: "Árvore › X"). */
/** `warn`: the view's own ⚠ right after its name (round 3, §2), built in, never patched in. */
export function arvKicker(t: Translator, root: ArvNode, whole: boolean, warn = false): string {
  // One meaning of "tópicos" in the app (T233 V2 round 2): every topic at every level, as Home
  // counts them; the level split stays in the columns' heads. None is not said.
  const total = topicTotal(root);
  const topicsPhrase = total > 0 ? countPhrase(t, "topics", total) : "";
  const lead = whole
    ? t("map.shape.kicker.tree")
    : t("map.shape.kicker.branch", {
        values: { name: warn ? `${root.name} \u26a0\ufe0e` : root.name }
      });
  return [
    lead,
    countPhrase(t, "notes", root.notes),
    topicsPhrase,
    countPhrase(t, "newThisWeek", root.grow)
  ]
    .filter((part) => part.length > 0)
    .join(" · ");
}

/** The child with most new notes; ties keep the drawing order (notes, then name). */
const grower = (node: ArvNode): ArvNode | null =>
  topicsOf(node).reduce<ArvNode | null>(
    (best, child) => (best === null || child.grow > best.grow ? child : best),
    null
  );

/**
 * The parts the headline names (the area with most new notes and its topic with most), kept as
 * their own blocks so the sentence and the drawing agree (round 3, §1).
 */
export function arvHeadlineKeys(root: ArvNode): ReadonlySet<string> {
  const keys = new Set<string>();
  if (root.grow <= 0) return keys;
  const area = grower(root);
  if (!area || area.grow <= 0) return keys;
  keys.add(area.key);
  const sub = grower(area);
  if (sub && sub.grow > 0) keys.add(sub.key);
  return keys;
}

/**
 * The headline (D9's rule; design §5.2): the part of the first column with most new notes; walking
 * down to the child with most new notes, the deepest part drawn as its own row that holds at least
 * half of it is named alone ("Medida de savings recebeu 9 das 25 notas novas da semana"); else the
 * part and its largest grower ("…, 24 delas em Métodos bayesianos"), the clause dropped when that
 * grower is not its own row. Nothing new: the largest part and its notes.
 */
/** `scope`: the part the view shows when it is not the whole tree (a hoist, a zoom), named in the
 * sentence so its totals never read as the library's (T233 V2 round 2). */
export function arvHeadline(
  t: Translator,
  root: ArvNode,
  layout: ArvLayout,
  scope: string | null = null
): string {
  const total = root.grow;
  const drawnRow = (node: ArvNode) =>
    layout.parts.some((part) => part.kind === "row" && part.node?.key === node.key);
  const first = topicsOf(root);
  if (total <= 0 || first.length === 0) {
    const largest = first[0];
    if (!largest) return "";
    return t(isArea(largest) ? "map.shape.headline.noneArea" : "map.shape.headline.noneTopic", {
      values: { name: largest.name, notes: countPhrase(t, "notes", largest.notes) }
    });
  }
  // Every block in one colour (a first import: everything is new): which part got most of the new
  // notes is no news, the sizes are (T233 V2 round 2). The headline names the biggest part.
  if (arvUniformStep(layout) !== null) {
    const largest = first.reduce((best, node) => (node.notes > best.notes ? node : best));
    const values = { name: largest.name, notes: countPhrase(t, "notes", largest.notes) };
    if (scope !== null)
      return t(
        isArea(largest) ? "map.shape.headline.biggestAreaIn" : "map.shape.headline.biggestTopicIn",
        { values: { ...values, scope } }
      );
    return t(
      isArea(largest) ? "map.shape.headline.biggestArea" : "map.shape.headline.biggestTopic",
      { values }
    );
  }
  const area = grower(root)!;
  let best: ArvNode | null = null;
  for (let at = grower(area); at !== null && at.grow > 0; at = grower(at))
    if (at.grow * 2 >= area.grow && drawnRow(at)) best = at;
  const received = (node: ArvNode) => {
    const values = {
      name: node.name,
      count: formatCount(t.locale, node.grow),
      total: formatCount(t.locale, total)
    };
    if (node.grow === total)
      return t(total === 1 ? "map.shape.headline.only" : "map.shape.headline.all", { values });
    if (scope !== null) return t("map.shape.headline.areaIn", { values: { ...values, scope } });
    return t("map.shape.headline.area", { values });
  };
  if (best) return received(best);
  const sub = grower(area);
  if (!sub || sub.grow <= 0 || !drawnRow(sub)) return received(area);
  return (
    received(area) +
    t(
      isSingular(t.locale, sub.grow)
        ? "map.shape.headline.clauseOne"
        : "map.shape.headline.clauseOther",
      {
        values: { count: formatCount(t.locale, sub.grow), name: sub.name }
      }
    )
  );
}

/**
 * The one fill step every block drawn shares (rows, rolls, direct parts and the strips' segments),
 * or null when the drawing holds two or more: then the colour says something and the key draws its
 * scale; with one step the key says so in a line (T233 V2 round 2: a first import drew one teal
 * everywhere under a three-step key).
 */
export function arvUniformStep(layout: ArvLayout): CellStep | null {
  const steps = new Set<CellStep>();
  for (const part of layout.parts) {
    if (part.notes <= 0) continue;
    steps.add(part.step);
    for (const segment of stripSegments(part, null)) steps.add(segment.step);
    if (steps.size > 1) return null;
  }
  const [only] = steps;
  return only ?? null;
}

/** Code-unit order, as `relationBranchColours` sorts a scope's groups (never the locale's). */
const codeUnits = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The colour of each node of the view when the fill scale has one step (T233 round 3): every part
 * is coloured by its group, the view's first level (its root's topic children), with the topic
 * colours the Grafo draws a scope's groups in (`--graph-topic-<i + 1>`): the groups take their
 * indices in the code-unit order of their titles (an unnamed topic as ""), then their ids, as
 * `relationBranchColours` orders them, so a first import reads as a map of its topics instead of one
 * flat colour. Keys: every node key under a group (its direct part included) → the token name.
 */
export function arvGroupHues(
  view: ArvNode,
  nodes: readonly Pick<TopicShapeNode, "id" | "title">[]
): Map<string, string> {
  const titleOf = new Map(nodes.map((node) => [node.id, node.title ?? ""]));
  const groups = view.children
    .filter((child) => child.kind === "topic")
    .sort(
      (x, y) =>
        codeUnits(titleOf.get(x.topicId) ?? "", titleOf.get(y.topicId) ?? "") ||
        codeUnits(x.topicId, y.topicId)
    );
  const hues = new Map<string, string>();
  const paint = (node: ArvNode, token: string) => {
    hues.set(node.key, token);
    for (const child of node.children) paint(child, token);
  };
  groups.forEach((group, index) => paint(group, graphTopicTokenName(index)));
  return hues;
}

/** The colour of a drawn part under `arvGroupHues`: its node's, or its members' when they share one. */
export function arvPartHue(part: ArvPart, hues: ReadonlyMap<string, string>): string | null {
  const keys = part.node ? [part.node.key] : part.members.map((member) => member.key);
  const tokens = new Set(keys.map((key) => hues.get(key) ?? null));
  const [only] = tokens;
  return tokens.size === 1 ? (only ?? null) : null;
}

/** What the first level of the view is called in the key: areas, topics, or both. */
export function arvGroupWord(view: ArvNode): "area" | "topic" | "mixed" {
  const groups = view.children.filter((child) => child.kind === "topic");
  const areas = groups.filter((group) => isArea(group)).length;
  return areas === 0 ? "topic" : areas === groups.length ? "area" : "mixed";
}

/** What the key says beyond its marks: the topics that share a line, and where subtopics open. */
export function arvKeyNotes(
  t: Translator,
  layout: ArvLayout,
  openOnly: { name: string } | null
): string[] {
  let topics = 0;
  let subtopics = 0;
  for (const part of layout.parts) {
    const shared =
      part.kind === "roll" ? part.members : part.kind === "row" ? (part.inline ?? []) : [];
    for (const member of shared) {
      if (member.kind !== "topic") continue;
      if (member.depth <= 2) topics += 1;
      else subtopics += 1;
    }
  }
  const notes: string[] = [];
  // One sentence for every small part shown together (round 3, §1).
  const counts = [
    topics > 0 ? countPhrase(t, "topics", topics) : "",
    subtopics > 0 ? countPhrase(t, "subtopics", subtopics) : ""
  ].filter((each) => each.length > 0);
  if (counts.length > 0)
    notes.push(t("map.shape.key.rolled", { values: { counts: counts.join(", ") } }));
  // Where the person was is the path bar's item on line 2 (round 6, §3).
  if (openOnly) notes.push(t("map.shape.key.openOnly", { values: { name: openOnly.name } }));
  return notes;
}

/**
 * An area is a first-level topic that holds topics (T233 V2, the orchestrator's ruling of 11-26): a
 * first-level topic with none under it is a topic, as Home names it, so a flat tree is "6 tópicos",
 * never "6 áreas, 0 tópicos".
 */
export function isArea(node: Pick<ArvNode, "depth" | "kind" | "subtopics" | "children">): boolean {
  return (
    node.kind === "topic" &&
    node.depth <= 1 &&
    (node.subtopics > 0 || node.children.some((child) => child.kind === "topic"))
  );
}

/** A node's level: área (a first-level topic with topics), tópico, subtópico. */
export function arvLevel(node: ArvNode): "area" | "topic" | "subtopic" {
  return node.depth <= 1
    ? isArea(node)
      ? "area"
      : "topic"
    : node.depth === 2
      ? "topic"
      : "subtopic";
}

/** The level word of a node: área, tópico, subtópico (`arvLevel`). */
export function levelWord(t: Translator, node: ArvNode): string {
  const level = arvLevel(node);
  return t(
    level === "area"
      ? "map.shape.level.area"
      : level === "topic"
        ? "map.shape.level.topic"
        : "map.shape.level.subtopic"
  );
}

/** "tópicos diretos" / "subtópico direto": the word for a node's children, as the readout counts them. */
export function directChildrenLabel(t: Translator, count: number, childDepth: number): string {
  const one = isSingular(t.locale, count);
  if (childDepth <= 2)
    return t(one ? "map.shape.readout.directTopicsOne" : "map.shape.readout.directTopicsOther");
  return t(one ? "map.shape.readout.directSubtopicsOne" : "map.shape.readout.directSubtopicsOther");
}

const arvHealthWordKeys = {
  good: "map.health.good",
  attention: "map.health.attention",
  violation: "map.health.violation"
} as const satisfies Record<TopicHealth, MessageKey>;

/** The accessible name of a drawn part: what it is, its notes and growth, and its marks. */
export function arvPartLabel(t: Translator, part: ArvPart): string {
  const growth = countPhrase(t, "newThisWeek", part.grow);
  const words = arvWords(t);
  if (part.kind === "roll") {
    const names = part.members
      .map((member) =>
        member.kind === "direct"
          ? member.unsorted
            ? words.unsorted(member.notes)
            : words.direct(member.notes)
          : // S10: a rolled member with a warning says it too.
            [member.name, formatCount(t.locale, member.notes)]
              .concat(member.health !== "good" ? [t(arvHealthWordKeys[member.health])] : [])
              .join(" ")
      )
      .join(", ");
    const topics = part.members.filter((member) => member.kind === "topic").length;
    const head = t(
      isSingular(t.locale, topics) ? "map.shape.rollLabelOne" : "map.shape.rollLabelOther",
      {
        values: { count: formatCount(t.locale, topics), names }
      }
    );
    return `${head}, ${growth}`;
  }
  const node = part.node!;
  const parts = [
    node.kind === "direct"
      ? node.unsorted
        ? words.unsorted(node.notes)
        : words.direct(node.notes)
      : node.name,
    node.kind === "direct" ? null : levelWord(t, node),
    node.kind === "direct" ? null : countPhrase(t, "notes", node.notes),
    growth,
    node.health !== "good" ? t(arvHealthWordKeys[node.health]) : null,
    // Children a row names itself: their warnings are named with it (S10).
    ...(part.inline ?? [])
      .filter((child) => child.kind === "topic" && child.health !== "good")
      .map((child) => `${child.name}: ${t(arvHealthWordKeys[child.health])}`),
    part.here ? t("map.chart.here") : null
  ];
  return parts.filter((each): each is string => each !== null && each.length > 0).join(", ");
}

/** A share as the locale prints a percent ("3 %", "18%"). */
export function percentText(t: Translator, share: number): string {
  return new Intl.NumberFormat(t.locale, { style: "percent", maximumFractionDigits: 0 })
    .format(share)
    .replace(/\u202f/gu, "\u00a0");
}

export interface ArvFact {
  id: string;
  value: string;
  label: string;
  /** A small line under the value ("(21 %)"). */
  note?: string;
}

export interface ArvWarningLine {
  word: string;
  text: string;
}

export interface ArvMeter {
  label: string;
  value: number;
  max: number;
  limit: number;
  /** The healthy band drawn on the scale (2-12 children, 7-16 areas: round 4, §4), its ends labelled. */
  band: { min: number; max: number; labels: readonly [string, string] };
  valueText: string;
}

const isFanOut = (warning: TopicShapeWarning) =>
  warning.code === "fan-out-outside-range" || warning.code === "fan-out-above-hard-max";

/** A fan-out Meter: "Tópicos diretos · 15 · limite 12" on the band's scale. */
function fanMeter(
  t: Translator,
  label: string,
  value: number,
  band: { min: number; max: number },
  limit: number
): ArvMeter {
  const low = value < band.min;
  return {
    label,
    value,
    limit,
    band: {
      ...band,
      labels: [formatCount(t.locale, band.min), formatCount(t.locale, band.max)] as const
    },
    max: Math.max(band.max + 2, limit, value + 1),
    valueText: t(low ? "map.shape.readout.meterValueLow" : "map.shape.readout.meterValue", {
      values: { count: formatCount(t.locale, value), limit: formatCount(t.locale, limit) }
    })
  };
}

export interface ArvSpark {
  values: number[];
  label: string;
  /** "há 90 dias: 46 · hoje: 74 (+7 em 7 dias)", printed above the line, from the line's own read. */
  range: string;
  /** The "+N" in 7 days the line itself shows (its last week). */
  week: number;
}

export interface ArvNodeReadout {
  kind: "node";
  key: string;
  node: ArvNode;
  title: string;
  /** "área · 7 tópicos, nenhum subtópico", "tópico em Memória e aprendizagem · 4 subtópicos". */
  line: string;
  facts: ArvFact[];
  warning: ArvWarningLine | null;
  meter: ArvMeter | null;
  /** The next step in plain words, with the part's own numbers (a part with a warning). */
  nextStep: string | null;
  spark: ArvSpark | null;
}

/** The fan-out warning of a topic, with its limit when the read gives one (`params.limit`). */
/**
 * I3's fan-out band, the topic-tree configuration's defaults (`defaultTopicTreeConfig.fanOut`,
 * `@app/domain/topic-tree`). The renderer's bundle has no alias for that subpath (the main
 * process's has), so the numbers are mirrored here and `arvore-model.test.ts` holds them equal to
 * the configuration's; the read's warnings carry the value only (S5).
 */
export const fanOutLimits = { min: 2, max: 12, hardMax: 16 } as const;
/** The areas band (`defaultTopicTreeConfig.areas`), mirrored the same way: the root's fan-out. */
export const areaLimits = { min: 7, max: 16 } as const;

function fanOutOf(warnings: readonly TopicShapeWarning[], topicId: string) {
  const warning = warnings.find((each) => each.topicId === topicId && isFanOut(each));
  if (!warning) return null;
  const value = warning.params.value;
  // S5: the invariant reports the value only; its limit is the topic-tree configuration's own
  // (`fanOut.max`, or `hardMax` past the hard limit: invariants.ts I3), never the read's.
  const fanOut = fanOutLimits;
  // Below the band (one child): measured against the least, "1 tópico direto; o mínimo é 2."
  const low = typeof value === "number" && value < fanOut.min;
  return {
    warning,
    value: typeof value === "number" ? value : null,
    low,
    limit: low
      ? fanOut.min
      : warning.code === "fan-out-above-hard-max"
        ? fanOut.hardMax
        : fanOut.max
  };
}

/** "área", "tópico em X", "subtópico em Y": where a node sits. */
function whereText(t: Translator, node: ArvNode, parent: ArvNode | undefined): string {
  if (node.depth <= 1) return levelWord(t, node);
  return t(node.depth === 2 ? "map.shape.readout.inArea" : "map.shape.readout.inTopic", {
    values: { name: parent?.name ?? "" }
  });
}

/** "em 7 dias": "+7" with "(21 %)" under it, or "nada novo" (round 3, §4). */
const growthFact = (t: Translator, grow: number, notes: number): ArvFact =>
  grow > 0
    ? {
        id: "growth",
        value: `+${formatCount(t.locale, grow)}`,
        label: t("map.shape.readout.week"),
        note: t("map.shape.readout.shareNote", {
          values: { share: percentText(t, notes > 0 ? grow / notes : 0) }
        })
      }
    : {
        id: "growth",
        value: t("map.shape.readout.nothingNew"),
        label: t("map.shape.readout.week")
      };

const notesFact = (t: Translator, notes: number): ArvFact => ({
  id: "notes",
  value: formatCount(t.locale, notes),
  label: t(
    isSingular(t.locale, notes) ? "map.shape.readout.notesOne" : "map.shape.readout.notesOther"
  )
});

/** The readout of one part of the tree (design §5.2 "Readout"). */
export function arvNodeReadout(
  t: Translator,
  node: ArvNode,
  path: readonly ArvNode[],
  input: {
    warnings: readonly TopicShapeWarning[];
    nodes: readonly TopicShapeNode[];
    daily: ReadonlyMap<string, readonly number[]> | null;
  }
): ArvNodeReadout {
  // S6: the read's own child count (`children`), listed or not.
  const children = node.subtopics;
  const deeper = Math.max(0, countTopicsBelow(node) - topicsOf(node).length);
  // A first-level topic that holds no topic is a topic: what it would hold are subtopics.
  const area = isArea(node);
  const childDepth = node.depth <= 1 && !area ? 3 : node.depth + 1;
  // A subtopic's readout has no subtopic line or figure (round 3, §4).
  const subtopic = node.depth >= 3 && children === 0;
  const counted = (n: number, depth: number) =>
    n === 0
      ? t(depth <= 2 ? "map.shape.readout.noTopics" : "map.shape.readout.noSubtopics")
      : depth <= 2
        ? countPhrase(t, "topics", n)
        : countPhrase(t, "subtopics", n);
  const contents =
    node.depth <= 1 && area
      ? `${counted(children, 2)}, ${counted(deeper, 3)}`
      : counted(children + deeper, 3);
  const facts: ArvFact[] = [
    notesFact(t, node.notes),
    ...(subtopic
      ? []
      : [
          {
            id: "children",
            value: formatCount(t.locale, children),
            label: directChildrenLabel(t, children, childDepth)
          }
        ]),
    growthFact(t, node.grow, node.notes)
  ];
  const childrenPhrase = (n: number) =>
    childDepth <= 2 ? countPhrase(t, "topics", n) : countPhrase(t, "subtopics", n);
  const direct = node.children.find((child) => child.kind === "direct")?.notes ?? 0;
  let warning: ArvWarningLine | null = null;
  let meter: ArvMeter | null = null;
  let nextStep: string | null = null;
  if (node.health !== "good") {
    // A leaf has no children to count: it prints no fan-out line (S6).
    const fan = children > 0 ? fanOutOf(input.warnings, node.topicId) : null;
    const shown = fan?.value ?? children;
    if (fan) {
      warning = {
        word: t(fan.low ? arvHealthWordKeys[node.health] : "map.shape.readout.tooBig"),
        text: t(fan.low ? "map.shape.readout.fanOutLow" : "map.shape.readout.fanOut", {
          values: {
            count: `${formatCount(t.locale, shown)} ${directChildrenLabel(t, shown, childDepth)}`,
            limit: formatCount(t.locale, fan.limit)
          }
        })
      };
      // The Meter in both forms: "Tópicos diretos · 15 · limite 12", "1 · mínimo 2" (round 3, §4),
      // on the 2-12 band's scale (round 4, §4).
      meter = fanMeter(
        t,
        sentenceCase(directChildrenLabel(t, 2, childDepth), t.locale),
        shown,
        { min: fanOutLimits.min, max: fanOutLimits.max },
        fan.limit
      );
      const values = {
        name: node.name,
        children: childrenPhrase(shown),
        direct: t(
          isSingular(t.locale, direct)
            ? "map.shape.readout.directNotesOne"
            : "map.shape.readout.directNotesOther",
          { values: { count: formatCount(t.locale, direct) } }
        )
      };
      nextStep = fan.low
        ? t(direct > 0 ? "map.shape.readout.nextStepLowDirect" : "map.shape.readout.nextStepLow", {
            values
          })
        : t("map.shape.readout.nextStepHigh", { values });
    } else {
      const own = input.warnings.find((each) => each.topicId === node.topicId);
      warning = {
        word: t(arvHealthWordKeys[node.health]),
        text: own ? reasonText(t, own) : t("topics.shape.warnings.reasons.other")
      };
      nextStep = t("map.shape.readout.nextStep");
    }
  }
  let spark: ArvSpark | null = null;
  if (input.daily && node.kind === "topic") {
    const values = cumulativeNotes(
      node.notes,
      subtreeDaily(input.nodes, input.daily, node.topicId)
    );
    if (values.length > 1) {
      const from = formatCount(t.locale, values[0]!);
      const to = formatCount(t.locale, values.at(-1)!);
      // The "+N" comes from the line's own read (its last 7 days), never from another count.
      const week = values.at(-1)! - (values.at(-8) ?? values[0]!);
      spark = {
        values,
        label: t("map.shape.readout.sparkLabel", { values: { from, to } }),
        range: t("map.shape.readout.sparkRange", {
          values: {
            from,
            to,
            growth: week > 0 ? `+${formatCount(t.locale, week)}` : formatCount(t.locale, 0)
          }
        }),
        week
      };
    }
  }
  return {
    kind: "node",
    key: node.key,
    node,
    title: node.name,
    line: subtopic
      ? whereText(t, node, path.at(-2))
      : `${whereText(t, node, path.at(-2))} · ${contents}`,
    facts,
    warning,
    meter,
    nextStep,
    spark
  };
}

export interface ArvWarningRow {
  key: string;
  /** The part it is about. */
  cellKey: string;
  name: string;
  where: string;
  /** "9 subtópicos · limite 6". */
  measure: string;
  tone: "warning" | "danger";
}

export interface ArvBar {
  key: string;
  name: string;
  grow: number;
  step: CellStep;
  share: string;
}

export interface ArvWholeReadout {
  kind: "whole";
  title: string;
  facts: ArvFact[];
  warnings: ArvWarningRow[];
  /** The shown part's own fan-out on its band (the root: the areas band), when it carries one. */
  meter: ArvMeter | null;
  bars: ArvBar[];
  /** Areas (the whole tree) or topics (a branch). */
  barsByArea: boolean;
}

/** The whole tree's (or a branch's) readout: its numbers, its warnings and new notes by part. */
export function arvWholeReadout(
  t: Translator,
  root: ArvNode,
  whole: boolean,
  warnings: readonly TopicShapeWarning[]
): ArvWholeReadout {
  const topics = topicTotal(root);
  // "tópicos" is every topic at every level, as the kicker and Home say it (T233 V2 round 2); none
  // is not a figure.
  const facts: ArvFact[] = [
    notesFact(t, root.notes),
    ...(topics > 0
      ? [
          {
            id: "topics",
            value: formatCount(t.locale, topics),
            label: t("map.shape.readout.topicsLabel")
          }
        ]
      : []),
    growthFact(t, root.grow, root.notes)
  ];
  const rows: ArvWarningRow[] = [];
  let meter: ArvMeter | null = null;
  warnings.forEach((warning, index) => {
    const isRoot = warning.topicId === null || warning.topicId === root.topicId;
    if (isRoot && root.depth === 0) {
      // The root's own fan-out is measured against the areas band; any other code says its reason.
      const value = warning.params.value;
      const areas = typeof value === "number" ? value : topicsOf(root).length;
      const low = areas < areaLimits.min;
      const limit = low ? areaLimits.min : areaLimits.max;
      if (isFanOut(warning))
        meter = fanMeter(t, t("map.chart.columns.areas"), areas, areaLimits, limit);
      rows.push({
        key: `root:${warning.code}:${index}`,
        cellKey: root.key,
        name: t("map.selected.wholeTree"),
        where: t("map.chart.columns.areas"),
        measure: isFanOut(warning)
          ? t(low ? "map.shape.readout.fanOutLow" : "map.shape.readout.fanOut", {
              values: {
                count: t(
                  isSingular(t.locale, areas) ? "map.shape.areasOne" : "map.shape.areasOther",
                  { values: { count: formatCount(t.locale, areas) } }
                ),
                limit: formatCount(t.locale, limit)
              }
            })
          : reasonText(t, warning),
        tone: warning.params.severity === "hard" ? "danger" : "warning"
      });
      return;
    }
    // A branch shown alone (the hoisted default): its own fan-out gets the Meter (round 4, §4).
    if (isRoot && warning.topicId !== null && isFanOut(warning) && meter === null) {
      const fan = fanOutOf([warning], warning.topicId);
      if (fan)
        meter = fanMeter(
          t,
          sentenceCase(directChildrenLabel(t, 2, root.depth + 1), t.locale),
          fan.value ?? topicsOf(root).length,
          { min: fanOutLimits.min, max: fanOutLimits.max },
          fan.limit
        );
    }
    if (warning.topicId === null) return;
    const path = arvPath(root, topicKey(warning.topicId));
    const node = path.at(-1);
    if (!node) return;
    const fan = fanOutOf([warning], warning.topicId);
    const shown = fan?.value ?? topicsOf(node).length;
    // Each row names its cause: "7 tópicos diretos; o limite é 6." (round 2, §3).
    rows.push({
      key: `${warning.topicId}:${warning.code}:${index}`,
      cellKey: node.key,
      name: node.name,
      where: whereText(t, node, path.at(-2)),
      measure: fan
        ? t(fan.low ? "map.shape.readout.fanOutLow" : "map.shape.readout.fanOut", {
            values: {
              count: `${formatCount(t.locale, shown)} ${directChildrenLabel(t, shown, node.depth + 1)}`,
              limit: formatCount(t.locale, fan.limit)
            }
          })
        : reasonText(t, warning),
      tone: warning.params.severity === "hard" ? "danger" : "warning"
    });
  });
  const bars = topicsOf(root)
    .map((node) => ({
      key: node.key,
      name: node.name,
      grow: node.grow,
      step: cellStepOf(node.grow, node.notes),
      share: percentText(t, node.notes > 0 ? node.grow / node.notes : 0)
    }))
    .sort((a, b) => b.grow - a.grow);
  return {
    kind: "whole",
    title: whole ? t("map.selected.wholeTree") : root.name,
    facts,
    warnings: rows,
    meter,
    bars,
    // "por área" only when every first-level topic is an area; else they are topics (T233 V2).
    barsByArea: root.depth === 0 && topicsOf(root).every(isArea)
  };
}

export interface ArvTableRow {
  key: string;
  name: string;
  /** Indent level below the view's root (0 for its first column). */
  level: number;
  notes: number;
  grow: number;
  health: TopicHealth;
  here: boolean;
}

/**
 * The table rows of the Árvore: every topic in reading order (`all`), or the inspector's short list:
 * the first column's parts, the way to where the person was and to the selection, and the
 * selection's first children.
 */
export function arvTableRows(
  root: ArvNode,
  options: { selectedKey: string | null; originKey: string | null; all: boolean; limit?: number }
): ArvTableRow[] {
  const open = new Set<string>();
  for (const key of [options.selectedKey, options.originKey])
    if (key) for (const node of arvPath(root, key)) open.add(node.key);
  const limit = options.limit ?? Number.POSITIVE_INFINITY;
  const rows: ArvTableRow[] = [];
  const emit = (node: ArvNode, level: number) => {
    if (rows.length >= limit) return;
    rows.push({
      key: node.key,
      name: node.name,
      level,
      notes: node.notes,
      grow: node.grow,
      health: node.health,
      here: node.key === options.originKey
    });
    const kids = topicsOf(node);
    if (options.all) for (const child of kids) emit(child, level + 1);
    else if (node.key === options.selectedKey)
      for (const child of kids.slice(0, 2)) emit(child, level + 1);
    else for (const child of kids) if (open.has(child.key)) emit(child, level + 1);
  };
  for (const node of topicsOf(root)) emit(node, 0);
  return rows;
}
