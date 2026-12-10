import type {
  LivingData,
  LivingEdge
} from "../../apps/desktop/src/renderer/components/graph/living";
import type { Stance } from "../../apps/desktop/src/renderer/lib/relation-stance";

/**
 * Libraries for the living graph's lab, generated in code from a seed: the same name gives the same
 * library on every machine. Shaped like a real one: hubs of a few dozen relations and many notes with
 * two to six (a fitness with a capped tail), about 8 % of notes with no connection, a quarter of the
 * relations still suggestions, most relations inside a topic, some across topics of an area and a
 * few bridges between areas; `medium` has a few notes without a place (cluster -1). `tiny` is the owner's library today, the hard case for the ramos: about
 * a third of its relations cross them.
 */

export type FixtureName = "tiny" | "medium" | "large" | "huge";

interface FixtureShape {
  notes: number;
  relations: number;
  areas: number;
  /** Topics that hold notes, per area: [min, max]; 1 is a one-level library. */
  topics: [number, number];
  /** Where a relation's other end is drawn from: its own topic, else its area, else (the rest) any note. */
  within: { topic: number; area: number };
  seed: number;
  /** Every this-many-th note loses its topic once its relations are drawn (the lens's "Sem lugar"). */
  looseEvery?: number;
}

export const fixtureShapes: Readonly<Record<FixtureName, FixtureShape>> = {
  // The owner's library today: 74 notes in 6 areas, one level.
  tiny: {
    notes: 74,
    relations: 150,
    areas: 6,
    topics: [1, 1],
    within: { topic: 0.62, area: 0 },
    seed: 74
  },
  medium: {
    notes: 1200,
    relations: 3400,
    areas: 9,
    topics: [4, 10],
    within: { topic: 0.76, area: 0.16 },
    seed: 1200,
    looseEvery: 80
  },
  large: {
    notes: 5000,
    relations: 15000,
    areas: 12,
    topics: [8, 22],
    within: { topic: 0.76, area: 0.16 },
    seed: 5000
  },
  huge: {
    notes: 20000,
    relations: 60000,
    areas: 14,
    topics: [20, 60],
    within: { topic: 0.76, area: 0.16 },
    seed: 20000
  }
};

/** mulberry32: small, fast and good enough for shapes. */
export function prng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const areaNames = [
  "Filosofia",
  "História",
  "Ciências da vida",
  "Economia",
  "Literatura",
  "Psicologia",
  "Tecnologia",
  "Artes visuais",
  "Política",
  "Física",
  "Música",
  "Educação",
  "Linguística",
  "Saúde"
];

const topicWords = [
  "Ética",
  "Memória",
  "Linguagem",
  "Método",
  "Instituições",
  "Evolução",
  "Mercados",
  "Narrativa",
  "Percepção",
  "Redes",
  "Poder",
  "Energia",
  "Ritmo",
  "Aprendizagem",
  "Tradução",
  "Cuidado",
  "Cidades",
  "Clima",
  "Arquivo",
  "Escala"
];
const topicTails = [
  "e virtude",
  "coletiva",
  "no século XX",
  "experimental",
  "e Estado",
  "das espécies",
  "de trabalho",
  "e autoria",
  "e atenção",
  "sociais",
  "e resistência",
  "renovável",
  "e forma",
  "ao longo da vida",
  "literária",
  "em saúde",
  "e mobilidade",
  "e risco",
  "digital",
  "e medida"
];

const subjects = [
  "a memória",
  "o hábito",
  "a confiança",
  "o tempo",
  "a atenção",
  "o acaso",
  "a escrita",
  "o erro",
  "a escala",
  "a cooperação",
  "o silêncio",
  "a forma",
  "o arquivo",
  "a dúvida",
  "o mapa",
  "a fronteira",
  "o ritmo",
  "a ordem",
  "o corpo",
  "a rede"
];
const objects = [
  "na ciência moderna",
  "em Aristóteles",
  "nas cidades",
  "e a sua medida",
  "segundo Bergson",
  "no aprendizado",
  "em sistemas complexos",
  "como prática",
  "na economia do cuidado",
  "contra o esquecimento",
  "e a imaginação",
  "nos arquivos coloniais",
  "na música de câmara",
  "em pequenas comunidades",
  "depois da imprensa"
];
const patterns = [
  (s: string, o: string) => `${cap(s)} ${o}`,
  (s: string) => `Notas sobre ${s}`,
  (s: string, o: string, t: string) => `${cap(s)}, ${t.toLowerCase()} ${o}`,
  (s: string) => cap(s.replace(/^(a|o) /u, "")),
  (s: string, o: string) => `Por que ${s} importa ${o}`,
  (s: string, _o: string, t: string) => `${t}: ${s}`,
  (s: string, o: string) => `Uma leitura de ${s} ${o}, com exemplos e objeções`
];
const cap = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

const kinds: readonly [Stance, number][] = [
  ["related", 0.38],
  ["supports", 0.2],
  ["extends", 0.15],
  ["example_of", 0.11],
  ["depends_on", 0.09],
  ["contradicts", 0.07]
];

export function makeFixture(name: FixtureName): LivingData {
  const shape = fixtureShapes[name];
  const random = prng(shape.seed);
  const pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)]!;
  const areas = Array.from({ length: shape.areas }, (_, index) => ({
    id: `area-${index}`,
    label: areaNames[index % areaNames.length]!,
    hue: index % 6
  }));
  // Area sizes are uneven: a few large, several small.
  const areaWeight = areas.map(() => 0.35 + random() ** 1.6 * 1.6);
  const clusters: { id: string; label: string; area: number; size: number }[] = [];
  const clusterWeight: number[] = [];
  areas.forEach((area, index) => {
    const [low, high] = shape.topics;
    const count = low + Math.floor(random() * (high - low + 1));
    for (let k = 0; k < count; k += 1) {
      clusters.push({
        id: `topic-${index}-${k}`,
        label: count === 1 ? area.label : `${pick(topicWords)} ${pick(topicTails)}`,
        area: index,
        size: 0
      });
      clusterWeight.push((areaWeight[index]! * (0.25 + random() ** 2 * 2)) / count);
    }
  });
  const total = clusterWeight.reduce((sum, value) => sum + value, 0);
  const nodes: { id: string; label: string; cluster: number; degree: number }[] = [];
  const byCluster: number[][] = clusters.map(() => []);
  // Every topic holds a few notes, the rest go by weight.
  const floor = Math.min(3, Math.floor(shape.notes / clusters.length));
  for (let i = 0; i < shape.notes; i += 1) {
    let cluster = 0;
    if (i < floor * clusters.length) cluster = i % clusters.length;
    else {
      let roll = random() * total;
      while (cluster < clusterWeight.length - 1 && roll > clusterWeight[cluster]!) {
        roll -= clusterWeight[cluster]!;
        cluster += 1;
      }
    }
    clusters[cluster]!.size += 1;
    byCluster[cluster]!.push(i);
    const title = pick(patterns)(pick(subjects), pick(objects), pick(topicWords));
    nodes.push({ id: `note-${i}`, label: title, cluster, degree: 0 });
  }
  // Fitness: a tail makes hubs (capped, so the largest hold a few dozen); orphans take none.
  const fitness = nodes.map(() => (random() < 0.08 ? 0 : 1 / Math.pow(1 - random() * 0.97, 0.9)));
  const byArea: number[][] = areas.map(() => []);
  nodes.forEach((node, index) => byArea[clusters[node.cluster]!.area]!.push(index));
  const weighted = (pool: readonly number[]) => {
    let sum = 0;
    for (const i of pool) sum += fitness[i]!;
    if (sum === 0) return -1;
    let roll = random() * sum;
    for (const i of pool) {
      roll -= fitness[i]!;
      if (roll <= 0) return i;
    }
    return pool[pool.length - 1]!;
  };
  const all = nodes.map((_, index) => index);
  // Any note with relations starts one (most hold two to six); its other end is a hub of the pool
  // most of the time (preferential attachment), any note of it otherwise, so no note is only a hub's
  // satellite and the hubs are not all wired to each other's leaves.
  const linked = all.filter((index) => fitness[index]! > 0);
  const anyOf = (pool: readonly number[]) => {
    for (let tries = 0; tries < 8; tries += 1) {
      const index = pool[Math.floor(random() * pool.length)]!;
      if (fitness[index]! > 0) return index;
    }
    return weighted(pool);
  };
  const edges: LivingEdge[] = [];
  const seen = new Set<string>();
  let guard = 0;
  while (edges.length < shape.relations && guard < shape.relations * 30) {
    guard += 1;
    if (linked.length < 2) break;
    const a = linked[Math.floor(random() * linked.length)]!;
    const roll = random();
    const cluster = nodes[a]!.cluster;
    const { topic, area } = shape.within;
    const pool =
      roll < topic
        ? byCluster[cluster]!
        : roll < topic + area
          ? byArea[clusters[cluster]!.area]!
          : all;
    const b = random() < 0.7 ? weighted(pool) : anyOf(pool);
    if (b < 0 || b === a) continue;
    const key = a < b ? `${a}:${b}` : `${b}:${a}`;
    if (seen.has(key)) continue;
    seen.add(key);
    let kindRoll = random();
    let kind: Stance = "related";
    for (const [candidate, share] of kinds) {
      if (kindRoll < share) {
        kind = candidate;
        break;
      }
      kindRoll -= share;
    }
    const directed = kind !== "related" && kind !== "contradicts" && random() < 0.7;
    edges.push({
      id: `relation-${edges.length}`,
      a,
      b,
      kind,
      suggested: random() < 0.25,
      arrow: directed ? (random() < 0.5 ? 1 : -1) : 0
    });
    nodes[a]!.degree += 1;
    nodes[b]!.degree += 1;
  }
  // A few notes without a place: some keep their relations (they lean toward them), the isolated
  // ones none.
  if (shape.looseEvery)
    nodes.forEach((node, index) => {
      if (index % shape.looseEvery! !== 7) return;
      clusters[node.cluster]!.size -= 1;
      node.cluster = -1;
    });
  return { key: `lab-${name}`, areas, clusters, nodes, edges };
}
