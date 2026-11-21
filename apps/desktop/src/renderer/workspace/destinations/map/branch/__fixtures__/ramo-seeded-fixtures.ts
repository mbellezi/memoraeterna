import type { Translator } from "@app/i18n";

import { numberedId } from "../../../../../components/viz/__fixtures__/id-fixtures";
import type { NeighbourFixtureKind } from "../../../../../components/viz/__fixtures__/neighbours-fixtures";
import { buildDialModel } from "../../../../../components/viz/dial/dial-model";
import { buildRamoModel, ramoTopicsOf, type RamoModel, type RamoNoteLeaf } from "../ramo-model";
import {
  toRamoReads,
  type RamoFixtureInput,
  type RamoFixtureNode,
  type RamoReads
} from "./ramo-fixtures";

/**
 * Seeded branches for Ramo's property tests: a random area of topics up to six levels deep, notes
 * listed in open topics, a selected note anywhere (deep ones hoist), connections of every kind on
 * notes and on collapsed topics, some of them suggestions, and a few notes outside the branch.
 * Titles mix short and long, accented words, so names wrap and cut. Round 2 widens it (`traits`):
 * the selected note's way closed at some topic (the anchor is a collapsed topic), heavy branches
 * (collapsed topics ending 5-60 connections each, up to ~3,000 in all), notes listed again as
 * secondary placements (the selected note among them), blank titles and unbreakable tokens.
 */
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

const words = [
  "memória",
  "aprendizagem",
  "curva",
  "esquecimento",
  "savings",
  "reaprendizagem",
  "sílabas",
  "intervalo",
  "retenção",
  "consolidação",
  "sono",
  "prática",
  "recuperação",
  "espaçamento",
  "evocação",
  "reconhecimento",
  "interferência",
  "Ebbinghaus",
  "cordel",
  "leitura",
  "lista",
  "experimento",
  "replicação",
  "transferência",
  "carga",
  "capacidade",
  "atenção",
  "narrativa",
  "infância",
  "Baddeley",
  "medida",
  "potência",
  "exponencial",
  "ajuste",
  "dados",
  "abertos",
  "a",
  "de",
  "em",
  "com",
  "e",
  "o",
  "na",
  "do"
];
const kinds: readonly NeighbourFixtureKind[] = [
  "supports",
  "extends",
  "exampleOf",
  "dependsOn",
  "related",
  "contradicts"
];

export interface GeneratedBranch {
  seed: number;
  input: RamoFixtureInput;
  reads: RamoReads;
  /** Whether the person's open topics (the fixture's) or the default rule open the branch. */
  useDefaultOpen: boolean;
  /** What this branch exercises (the property tests count them). */
  traits: {
    collapsedPath: boolean;
    heavy: boolean;
    secondary: number;
    selectedSecondary: boolean;
    blank: number;
    longToken: number;
  };
}

const longTokens = [
  "https://doi.org/10.1037/0033-2909.132.3.354-supplementary-materials-table-S4",
  "Supercalifragilisticexpialidociousantidisestablishmentarianism-memória",
  "10.1016/j.jml.2019.104046#appendix-B-replication-data"
];

export function generatedBranch(seed: number): GeneratedBranch {
  const random = mulberry32(seed);
  const int = (lo: number, hi: number) => lo + Math.floor(random() * (hi - lo + 1));
  const pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)]!;
  let counter = 0;
  const id = () => numberedId(seed * 10_000 + counter++);
  const heavy = random() < 0.2;
  const traits: GeneratedBranch["traits"] = {
    collapsedPath: false,
    heavy,
    secondary: 0,
    selectedSecondary: false,
    blank: 0,
    longToken: 0
  };
  const phrase = (lo: number, hi: number) => {
    const roll = random();
    if (roll < 0.04) {
      traits.blank += 1;
      return roll < 0.02 ? "" : "   ";
    }
    const text = Array.from({ length: int(lo, hi) }, () => pick(words)).join(" ");
    if (roll < 0.1) {
      traits.longToken += 1;
      return `${text.charAt(0).toUpperCase()}${text.slice(1)} ${pick(longTokens)}`;
    }
    return text.charAt(0).toUpperCase() + text.slice(1);
  };
  const relation = (count = 1): RamoFixtureNode["relation"] => ({
    kind: pick(kinds),
    suggested: random() < 0.25,
    count
  });
  const node = (
    type: RamoFixtureNode["type"],
    name: string,
    notes: number | null,
    rest: Partial<RamoFixtureNode> = {}
  ): RamoFixtureNode => ({
    id: id(),
    type,
    name,
    notes,
    open: false,
    onPath: false,
    selected: false,
    relation: null,
    more: null,
    where: null,
    children: [],
    ...rest
  });

  const maxDepth = int(1, 6);
  const topic = (level: number): RamoFixtureNode => {
    const hasSubtopics = level < maxDepth && random() < 0.55;
    if (hasSubtopics) {
      const kids = Array.from({ length: int(1, 5) }, () => topic(level + 1));
      const direct = random() < 0.4 ? int(1, 30) : 0;
      const notes = kids.reduce((sum, kid) => sum + (kid.notes ?? 0), 0) + direct;
      return node(level === 1 ? "topic" : "subtopic", phrase(1, 6), notes, {
        open: random() < 0.6,
        children: direct > 0 ? [...kids, node("direct", "", direct, { where: "topic" })] : kids
      });
    }
    const notes = int(1, heavy ? 80 : 40);
    const shown = Math.min(notes, int(0, heavy ? 8 : 3));
    const open = shown > 0 && random() < 0.6;
    const children: RamoFixtureNode[] = open
      ? [
          ...Array.from({ length: shown }, () =>
            node("note", phrase(2, 16), null, random() < 0.6 ? { relation: relation() } : {})
          ),
          ...(notes > shown ? [node("more", "", null, { more: notes - shown })] : [])
        ]
      : [];
    return node(level === 1 ? "topic" : "subtopic", phrase(1, 6), notes, {
      open,
      children,
      ...(!open && random() < (heavy ? 0.6 : 0.3)
        ? { relation: relation(heavy ? int(5, 60) : int(1, 4)) }
        : {})
    });
  };
  const topics = Array.from({ length: int(1, 12) }, () => topic(1));
  const rootDirect = random() < 0.5 ? int(1, 30) : 0;
  const root = node(
    "root",
    phrase(1, 4),
    topics.reduce((sum, kid) => sum + (kid.notes ?? 0), 0) + rootDirect,
    {
      open: true,
      children:
        rootDirect > 0 ? [...topics, node("direct", "", rootDirect, { where: "area" })] : topics
    }
  );

  // The selected note: in a random topic (or the area itself), every topic on its way open.
  const all: { node: RamoFixtureNode; chain: RamoFixtureNode[] }[] = [{ node: root, chain: [] }];
  const walk = (at: RamoFixtureNode, chain: RamoFixtureNode[]) => {
    for (const kid of at.children)
      if (kid.type === "topic" || kid.type === "subtopic") {
        all.push({ node: kid, chain: [...chain, kid] });
        walk(kid, [...chain, kid]);
      }
  };
  walk(root, []);
  const home = pick(all);
  const selected = node("note", phrase(2, 22), null, { selected: true, onPath: true });
  home.node.children = [selected, ...home.node.children];
  home.node.notes = (home.node.notes ?? 0) + 1;
  for (const each of home.chain) {
    each.open = true;
    each.onPath = true;
  }
  // The way closed at one of its topics: the anchor becomes that collapsed topic.
  if (home.chain.length > 0 && random() < 0.25) {
    pick(home.chain).open = false;
    traits.collapsedPath = true;
  }

  // Secondary placements: notes (the selected one among them) listed again in other open topics.
  if (random() < 0.35) {
    const listed = all.flatMap(({ node: at }) =>
      at.children.filter((kid) => kid.type === "note" && !kid.secondary)
    );
    const hosts = all.filter(({ node: at }) => at.open && at !== root);
    for (let count = int(1, 4); count > 0 && hosts.length > 0 && listed.length > 0; count -= 1) {
      const leaf = random() < 0.3 ? selected : pick(listed);
      const host = pick(hosts).node;
      if (host.children.includes(leaf)) continue;
      host.children = [...host.children, { ...leaf, selected: false, secondary: true }];
      traits.secondary += 1;
      if (leaf === selected) traits.selectedSecondary = true;
    }
  }

  const outside = Array.from({ length: int(0, 3) }, () => ({
    id: id(),
    kind: pick(kinds),
    title: phrase(2, 12),
    path: [phrase(1, 3), phrase(1, 3)]
  }));
  const input: RamoFixtureInput = { variant: `generated-${seed}`, root, outside };
  return { seed, input, reads: toRamoReads(input), useDefaultOpen: random() < 0.3, traits };
}

/** The model a fixture's reads give (what the lens computes from the same three answers). */
export function ramoModelOf(
  reads: RamoReads,
  t: Translator,
  open: ReadonlySet<string> | null = new Set(reads.open)
): RamoModel {
  const topics = ramoTopicsOf(reads.shape.nodes);
  const dial = buildDialModel(reads.neighbourhood, t("map.grafo.center.untitled"));
  const pages = new Map<string, readonly RamoNoteLeaf[]>();
  for (const [topicId, page] of reads.notes)
    pages.set(
      topicId,
      page.slice(0, 4).map((item) => ({ id: item.id, title: item.title }))
    );
  return buildRamoModel({
    topics,
    rootId: reads.areaId,
    selected: { id: dial.focus.id, title: dial.focus.title, place: dial.focus.place },
    neighbours: dial.neighbours,
    neighbourTotal: dial.total,
    pages,
    open,
    untitled: t("map.grafo.center.untitled"),
    locale: t.locale
  });
}
