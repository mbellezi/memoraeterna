import { describe, expect, it } from "vitest";
import libraryTiny from "../../../workspace/destinations/map/library/__fixtures__/library-tiny.json";
import type { LivingDims, LivingForces, LivingLayoutInit } from "./contract";
import { createLivingPhysics, type LivingPhysics } from "./physics";
import { livingForceDefaults, livingPhysicsConfig } from "./physics-config";
import { livingGlobeRadius } from "./seeds";

/** A seeded generator for fixtures only (the physics itself never draws a random number). */
function generator(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

/**
 * A library-like graph: areas of clusters, most relations inside a cluster, some inside an area,
 * a few across; targets favour a cluster's first notes, so there are hubs and leaves.
 */
function library(options: {
  dims: LivingDims;
  notes: number;
  edges: number;
  areas: number;
  clustersPerArea: number;
  /** Areas of falling sizes (area a's share ∝ 1 / (a + 1.5)), as in a real library; else equal. */
  uneven?: boolean;
  forces?: Partial<LivingForces>;
}): LivingLayoutInit {
  const random = generator(11);
  const clusters = options.areas * options.clustersPerArea;
  const clusterArea = Int32Array.from({ length: clusters }, (_, c) =>
    Math.floor(c / options.clustersPerArea)
  );
  const shares = Array.from({ length: options.areas }, (_, a) => 1 / (a + 1.5));
  const total = shares.reduce((sum, share) => sum + share, 0);
  const ends: number[] = [];
  shares.reduce((end, share) => (ends.push(end + share / total), end + share / total), 0);
  const cluster = Int32Array.from({ length: options.notes }, (_, i) => {
    if (!options.uneven) return i % clusters;
    const area = ends.findIndex((end) => (i + 0.5) / options.notes < end);
    return (
      (area < 0 ? options.areas - 1 : area) * options.clustersPerArea +
      (i % options.clustersPerArea)
    );
  });
  const members: number[][] = Array.from({ length: clusters }, () => []);
  cluster.forEach((c, i) => members[c]!.push(i));
  const pick = (list: number[]) => list[Math.floor(random() ** 2.5 * list.length)]!;
  const edges: number[] = [];
  while (edges.length < options.edges * 2) {
    const a = Math.floor(random() * options.notes);
    const c = cluster[a]!;
    const roll = random();
    const b =
      roll < 0.8
        ? pick(members[c]!)
        : roll < 0.95
          ? pick(
              members[
                clusterArea[c]! * options.clustersPerArea +
                  Math.floor(random() * options.clustersPerArea)
              ]!
            )
          : Math.floor(random() * options.notes);
    if (a !== b) edges.push(a, b);
  }
  const base = options.dims === 2 ? livingForceDefaults.flat : livingForceDefaults.globe;
  return {
    dims: options.dims,
    count: options.notes,
    seeds: null,
    cluster,
    clusterArea,
    edges: Uint32Array.from(edges),
    weights: new Float32Array(options.edges).fill(1),
    restLengths: null,
    pins: new Float32Array(0),
    forces: { ...base, ...options.forces },
    start: "live"
  };
}

const at = (positions: Float32Array, i: number) =>
  [positions[i * 3]!, positions[i * 3 + 1]!, positions[i * 3 + 2]!] as const;
const distance = (a: readonly number[], b: readonly number[]) =>
  Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);
const radius = (positions: Float32Array) => {
  let max = 0;
  for (let i = 0; i < positions.length / 3; i += 1)
    max = Math.max(max, Math.hypot(...at(positions, i)));
  return max;
};
const secondsOf = (ticks: number) => (ticks * livingPhysicsConfig.tickMs) / 1000;

function settle(physics: LivingPhysics, cap = 2000, watch?: (positions: Float32Array) => void) {
  for (let tick = 1; tick <= cap; tick += 1) {
    const rest = physics.tick();
    watch?.(physics.positions());
    if (rest) return tick;
  }
  throw new Error("living physics did not come to rest");
}

function centroids(positions: Float32Array, groupOf: (note: number) => number) {
  const sums = new Map<number, [number, number, number, number]>();
  for (let i = 0; i < positions.length / 3; i += 1) {
    const sum = sums.get(groupOf(i)) ?? [0, 0, 0, 0];
    const [x, y, z] = at(positions, i);
    sums.set(groupOf(i), [sum[0] + x, sum[1] + y, sum[2] + z, sum[3] + 1]);
  }
  return new Map([...sums].map(([key, [x, y, z, n]]) => [key, [x / n, y / n, z / n] as const]));
}

function neighboursOf(init: LivingLayoutInit) {
  const neighbours = new Map<number, Set<number>>();
  for (let e = 0; e < init.edges.length; e += 2) {
    const a = init.edges[e]!;
    const b = init.edges[e + 1]!;
    (neighbours.get(a) ?? neighbours.set(a, new Set()).get(a)!).add(b);
    (neighbours.get(b) ?? neighbours.set(b, new Set()).get(b)!).add(a);
  }
  return neighbours;
}

/** The eigenvalues of a symmetric 3×3 matrix (the trigonometric closed form). */
function eigenvalues(m: number[][]) {
  const [[a, b, c], [, d, e], [, , f]] = m as [number[], number[], number[]] as [
    [number, number, number],
    [number, number, number],
    [number, number, number]
  ];
  const q = (a + d + f) / 3;
  const off = b * b + c * c + e * e;
  const p = Math.sqrt(((a - q) ** 2 + (d - q) ** 2 + (f - q) ** 2 + 2 * off) / 6);
  if (p === 0) return [q, q, q];
  const n = [
    [(a - q) / p, b / p, c / p],
    [b / p, (d - q) / p, e / p],
    [c / p, e / p, (f - q) / p]
  ] as const;
  const det =
    n[0][0] * (n[1][1] * n[2][2] - n[1][2] * n[2][1]) -
    n[0][1] * (n[1][0] * n[2][2] - n[1][2] * n[2][0]) +
    n[0][2] * (n[1][0] * n[2][1] - n[1][1] * n[2][0]);
  const phi = Math.acos(Math.min(1, Math.max(-1, det / 2))) / 3;
  const first = q + 2 * p * Math.cos(phi);
  const third = q + 2 * p * Math.cos(phi + (2 * Math.PI) / 3);
  return [first, 3 * q - first - third, third];
}

/**
 * The library lens's 74-note fixture (the owner's library today: 6 ramos, 150 relations, a fifth of
 * them across ramos) as its model hands it to the scene: a cluster per topic that holds notes, an
 * area per ramo, the notes with no place as a group of their own.
 */
function lensLibrary(
  dims: LivingDims,
  extraAcross = 0,
  /** The notes with no place as the contract has them (cluster -1) instead of an area of their own. */
  loose = false
): LivingLayoutInit & { areaOf: (i: number) => number } {
  const raw = libraryTiny as unknown as {
    topics: { id: string; areaId: string }[];
    notes: { id: string; topicId: string | null }[];
    edges: { a: string; b: string; suggested: boolean }[];
  };
  const topics = new Map(raw.topics.map((topic) => [topic.id, topic]));
  const areaKeys: string[] = [];
  const clusterKeys: string[] = [];
  const clusterArea: number[] = [];
  const cluster = raw.notes.map((note) => {
    const topic = note.topicId ? topics.get(note.topicId) : undefined;
    const area = topic ? topic.areaId : "none";
    const key = topic ? topic.id : "none";
    if (!areaKeys.includes(area)) areaKeys.push(area);
    if (!clusterKeys.includes(key)) {
      clusterKeys.push(key);
      clusterArea.push(areaKeys.indexOf(area));
    }
    return clusterKeys.indexOf(key);
  });
  const index = new Map(raw.notes.map((note, i) => [note.id, i]));
  const pairs: number[] = [];
  const weights: number[] = [];
  for (const edge of raw.edges) {
    const a = index.get(edge.a);
    const b = index.get(edge.b);
    if (a === undefined || b === undefined || a === b) continue;
    pairs.push(a, b);
    weights.push(edge.suggested ? 0.5 : 1);
  }
  const areaOf = (i: number) => clusterArea[cluster[i]!]!;
  // The harder case: more relations across ramos, between notes drawn at random.
  const random = generator(23);
  for (let k = 0; k < extraAcross; k += 1) {
    const a = Math.floor(random() * raw.notes.length);
    const b = Math.floor(random() * raw.notes.length);
    if (areaOf(a) === areaOf(b)) continue;
    pairs.push(a, b);
    weights.push(1);
  }
  return {
    dims,
    count: raw.notes.length,
    seeds: null,
    cluster: Int32Array.from(cluster, (c) => (loose && clusterKeys[c] === "none" ? -1 : c)),
    clusterArea: Int32Array.from(clusterArea),
    edges: Uint32Array.from(pairs),
    weights: Float32Array.from(weights),
    restLengths: null,
    pins: new Float32Array(0),
    forces: dims === 2 ? livingForceDefaults.flat : livingForceDefaults.globe,
    start: "live",
    areaOf: (i: number) => (loose && clusterKeys[cluster[i]!] === "none" ? -1 : areaOf(i))
  };
}

const medium = (dims: LivingDims) =>
  library({ dims, notes: 300, edges: 900, areas: 6, clustersPerArea: 5 });

/** The elastic net's forces: soft (a branch's lean, as the Grafo's preset) and stiff (relations as firm as a library's). */
const softNet: LivingForces = {
  ...livingForceDefaults.flat,
  repulsion: 0,
  gravity: 0,
  cluster: 0,
  collide: 0,
  linkStrength: 0.025,
  anchor: 0.6,
  damping: 0.2
};
const stiffNet: LivingForces = { ...softNet, linkStrength: 0.5, anchor: 0.5, damping: 0.25 };

/** A designed picture: notes spread over a square at least ~20 units apart, relations at their drawn lengths, at rest. */
function elasticNet(options: { notes: number; relations: number; seed: number }) {
  const random = generator(options.seed);
  const { notes } = options;
  const side = Math.sqrt(notes) * 40;
  const seeds = new Float32Array(notes * 3);
  for (let i = 0; i < notes; i += 1) {
    seeds[i * 3] = (i % Math.ceil(Math.sqrt(notes))) * 40 + random() * 20 - side / 2;
    seeds[i * 3 + 1] = Math.floor(i / Math.ceil(Math.sqrt(notes))) * 40 + random() * 20 - side / 2;
  }
  const edges: number[] = [];
  const seen = new Set<string>();
  while (edges.length < options.relations * 2) {
    const a = Math.floor(random() * notes);
    // Mostly near notes, as a branch's topics draw them; a few across.
    const b =
      random() < 0.85
        ? Math.min(notes - 1, Math.max(0, a + Math.round((random() - 0.5) * 24)))
        : Math.floor(random() * notes);
    const key = `${Math.min(a, b)}:${Math.max(a, b)}`;
    if (a === b || seen.has(key)) continue;
    seen.add(key);
    edges.push(a, b);
  }
  const restLengths = Float32Array.from({ length: options.relations }, (_, e) =>
    distance(at(seeds, edges[e * 2]!), at(seeds, edges[e * 2 + 1]!))
  );
  return {
    dims: 2,
    count: notes,
    seeds,
    cluster: new Int32Array(notes).fill(-1),
    clusterArea: new Int32Array(0),
    edges: Uint32Array.from(edges),
    weights: new Float32Array(options.relations).fill(1),
    restLengths,
    pins: new Float32Array(0),
    forces: softNet,
    start: "rest"
  } satisfies LivingLayoutInit;
}

describe("the living graph's physics (F7: graphs that feel physical)", () => {
  it.each([2, 3] as const)(
    "is deterministic in %iD: the same opening gives the same picture",
    (dims) => {
      const first = createLivingPhysics(medium(dims));
      const second = createLivingPhysics(medium(dims));
      for (let tick = 0; tick < 80; tick += 1) {
        first.tick();
        second.tick();
      }
      expect(Array.from(first.positions())).toEqual(Array.from(second.positions()));
      if (dims === 2)
        expect(
          first
            .positions()
            .filter((_, i) => i % 3 === 2)
            .every((z) => z === 0)
        ).toBe(true);
    }
  );

  it.each([2, 3] as const)(
    "settles a 300-note, 900-relation library in %iD within 6 s, never flying out",
    (dims) => {
      const physics = createLivingPhysics(medium(dims));
      const seeded = radius(physics.positions());
      let widest = seeded;
      const ticks = settle(physics, 2000, (positions) => {
        widest = Math.max(widest, radius(positions));
      });
      console.info(
        `living ${dims}D settle: ${ticks} ticks (${secondsOf(ticks).toFixed(2)} s), widest ${(widest / seeded).toFixed(2)}× the seed radius`
      );
      expect(secondsOf(ticks)).toBeLessThan(6);
      expect(widest).toBeLessThan(seeded * 3);
      expect(physics.positions().every(Number.isFinite)).toBe(true);
    }
  );

  it.each([2, 3] as const)("keeps clusters tight and areas apart in %iD", (dims) => {
    const init = medium(dims);
    const physics = createLivingPhysics(init);
    settle(physics);
    const positions = physics.positions();
    let intra = 0;
    let pairs = 0;
    for (let i = 0; i < init.count; i += 1)
      for (let j = i + 1; j < init.count; j += 1)
        if (init.cluster[i] === init.cluster[j]) {
          intra += distance(at(positions, i), at(positions, j));
          pairs += 1;
        }
    const clusterCentres = [...centroids(positions, (i) => init.cluster[i]!).values()];
    let inter = 0;
    let centrePairs = 0;
    clusterCentres.forEach((a, i) =>
      clusterCentres.slice(i + 1).forEach((b) => {
        inter += distance(a, b);
        centrePairs += 1;
      })
    );
    const ratio = intra / pairs / (inter / centrePairs);
    const areaOf = (i: number) => init.clusterArea[init.cluster[i]!]!;
    const areaCentres = centroids(positions, areaOf);
    // An area's spread: its notes' mean distance from its centre.
    const spread = new Map<number, number>();
    for (let i = 0; i < init.count; i += 1)
      spread.set(
        areaOf(i),
        (spread.get(areaOf(i)) ?? 0) + distance(at(positions, i), areaCentres.get(areaOf(i))!) / 50
      );
    let closest = Infinity;
    for (const [a, ca] of areaCentres)
      for (const [b, cb] of areaCentres)
        if (a < b)
          closest = Math.min(closest, distance(ca, cb) / ((spread.get(a)! + spread.get(b)!) / 2));
    console.info(
      `living ${dims}D clusters: intra/inter ${ratio.toFixed(2)}; closest areas ${closest.toFixed(2)}× their spread apart`
    );
    expect(ratio).toBeLessThan(0.6);
    expect(closest).toBeGreaterThan(0.8);
  });

  describe("the globe is one round ball, filled to its core, its ramos packed in it as lumps", () => {
    /** The settled ball's shape, measured on the notes with a place around their centre. */
    function ballShape(
      init: LivingLayoutInit,
      positions: Float32Array,
      areaOf: (i: number) => number
    ) {
      const placed = [...Array(init.count).keys()].filter((i) => areaOf(i) >= 0);
      const n = placed.length;
      const mean = [0, 1, 2].map(
        (k) => placed.reduce((sum, i) => sum + positions[i * 3 + k]!, 0) / n
      );
      const rel = placed.map((i) => at(positions, i).map((v, k) => v - mean[k]!));
      const radii = rel.map((v) => Math.hypot(v[0]!, v[1]!, v[2]!)).sort((a, b) => a - b);
      const share = (values: number[], q: number) => values[Math.floor(q * (values.length - 1))]!;
      const r95 = share(radii, 0.95);
      // Round from every side: the 95th-percentile half-width along 60 directions, and the
      // principal extents (square roots of the covariance's eigenvalues), each against their mean.
      const sides = Array.from({ length: 60 }, (_, k) => {
        const h = 1 - (2 * (k + 0.5)) / 60;
        const ring = Math.sqrt(1 - h * h);
        const turn = k * Math.PI * (3 - Math.sqrt(5));
        const u = [Math.cos(turn) * ring, h, Math.sin(turn) * ring];
        return share(
          rel
            .map((v) => Math.abs(v[0]! * u[0]! + v[1]! * u[1]! + v[2]! * u[2]!))
            .sort((a, b) => a - b),
          0.95
        );
      });
      const off = (values: number[]) => {
        const m = values.reduce((sum, v) => sum + v, 0) / values.length;
        return Math.max(...values.map((v) => Math.abs(v / m - 1)));
      };
      const cov = [0, 1, 2].map((a) =>
        [0, 1, 2].map((b) => rel.reduce((sum, v) => sum + v[a]! * v[b]!, 0) / n)
      );
      const beyond = radii.filter((r) => r > 1.15 * r95).length / n;
      const inner = radii.filter((r) => r < r95 / 2).length / n;
      const octants = new Array<number>(8).fill(0);
      for (const v of rel)
        octants[(v[0]! > 0 ? 1 : 0) | (v[1]! > 0 ? 2 : 0) | (v[2]! > 0 ? 4 : 0)]! += 1;
      // Four shells of equal volume out to R95.
      const shells = [0, 0, 0, 0];
      for (const r of radii)
        if (r <= r95) shells[Math.min(3, Math.floor(4 * (r / r95) ** 3))]! += 1;
      // The ramos.
      const ramos = new Map<number, number[]>();
      placed.forEach((i, k) => ramos.set(areaOf(i), [...(ramos.get(areaOf(i)) ?? []), k]));
      const centre = new Map(
        [...ramos].map(([a, ks]) => [
          a,
          [0, 1, 2].map((d) => ks.reduce((sum, k) => sum + rel[k]![d]!, 0) / ks.length)
        ])
      );
      // A ramo's room: the radius its share of the ball would have.
      const room = (a: number) => r95 * Math.cbrt(ramos.get(a)!.length / n);
      const intra: number[] = [];
      const astray: number[] = [];
      const astrayBeyondOne: number[] = [];
      const plainAstray: number[] = [];
      for (const [a, ks] of ramos) {
        let sum = 0;
        let pairs = 0;
        for (let x = 0; x < ks.length; x += 1)
          for (let y = x + 1; y < ks.length; y += 1) {
            sum += distance(rel[ks[x]!]!, rel[ks[y]!]!);
            pairs += 1;
          }
        intra.push(pairs ? sum / pairs : 0);
        let lost = 0;
        let plain = 0;
        for (const k of ks) {
          const own = distance(rel[k]!, centre.get(a)!);
          const others = [...centre].filter(([b]) => b !== a);
          if (others.some(([, c]) => distance(rel[k]!, c) < own)) plain += 1;
          if (
            others.some(
              ([b, c]) => distance(rel[k]!, c) ** 2 - room(b) ** 2 < own ** 2 - room(a) ** 2
            )
          )
            lost += 1;
        }
        astray.push(lost / ks.length);
        // A single note astray is let pass (12 % of a ramo of 8 notes is under one note).
        astrayBeyondOne.push(lost > 1 ? lost / ks.length : 0);
        plainAstray.push(plain / ks.length);
      }
      // Each note's distance to the nearest note of another ramo; a ramo's seam is the tenth
      // percentile of its notes' (the notes that face a neighbour).
      const ramoOf = placed.map((i) => areaOf(i));
      const nearest = rel.map((p, k) => {
        let best = Infinity;
        rel.forEach((q, j) => {
          if (ramoOf[j] !== ramoOf[k]) best = Math.min(best, distance(p, q));
        });
        return best;
      });
      const seams = [...ramos.values()]
        .map((ks) =>
          share(
            ks.map((k) => nearest[k]!).sort((a, b) => a - b),
            0.1
          )
        )
        .sort((a, b) => a - b);
      return {
        r95,
        offset: Math.hypot(mean[0]!, mean[1]!, mean[2]!) / r95,
        sides: off(sides),
        extents: off(eigenvalues(cov).map(Math.sqrt)),
        beyond,
        inner,
        octants,
        shells,
        shellsOff: off(shells),
        intra: intra.reduce((sum, v) => sum + v, 0) / intra.length / r95,
        // The ramos' centres from the middle (in R95), the biggest first.
        depth: [...ramos]
          .sort((a, b) => b[1].length - a[1].length || a[0] - b[0])
          .map(([a]) => Math.hypot(...centre.get(a)!) / r95),
        astray: Math.max(...astray),
        astrayBeyondOne: Math.max(...astrayBeyondOne),
        plainAstray: Math.max(...plainAstray),
        seam: share(seams, 0.5) / init.forces.linkDistance,
        nearest:
          share(
            [...nearest].sort((a, b) => a - b),
            0.5
          ) / init.forces.linkDistance
      };
    }

    const fixtures = {
      "74 notes, 6 ramos (the owner's library)": () => lensLibrary(3, 0, true),
      "720 notes, 12 ramos": () =>
        library({ dims: 3, notes: 720, edges: 2100, areas: 12, clustersPerArea: 5, uneven: true }),
      "1,200 notes, 9 ramos": () =>
        library({ dims: 3, notes: 1200, edges: 3400, areas: 9, clustersPerArea: 6, uneven: true }),
      "5,000 notes, 12 ramos": () =>
        library({
          dims: 3,
          notes: 5000,
          edges: 15000,
          areas: 12,
          clustersPerArea: 15,
          uneven: true
        })
    };

    it.each(Object.keys(fixtures) as (keyof typeof fixtures)[])(
      "%s: round from every side, filled evenly, ramos adjacent lumps (numbers printed)",
      { timeout: 60_000 },
      (name) => {
        const init = fixtures[name]();
        const areaOf = (i: number) => {
          const c = init.cluster[i]!;
          return c >= 0 ? init.clusterArea[c]! : -1;
        };
        const physics = createLivingPhysics(init);
        const seeded = radius(physics.positions());
        let widest = seeded;
        const ticks = settle(physics, 2000, (p) => {
          widest = Math.max(widest, radius(p));
        });
        const positions = physics.positions();
        const shape = ballShape(init, positions, areaOf);
        const ball = livingGlobeRadius(
          [...Array(init.count).keys()].filter((i) => areaOf(i) >= 0).length,
          init.forces.linkDistance
        );
        const loose = [...Array(init.count).keys()]
          .filter((i) => areaOf(i) < 0)
          .map((i) => Math.hypot(...at(positions, i)) / ball);
        console.info(
          `living globe ${name}: settled in ${secondsOf(ticks).toFixed(2)} s, widest ${(widest / seeded).toFixed(2)}× the seed; R95 ${(shape.r95 / init.forces.linkDistance).toFixed(1)} links (${(shape.r95 / ball).toFixed(2)} R); ` +
            `centre off by ${(shape.offset * 100).toFixed(1)} % of R95; sides ±${(shape.sides * 100).toFixed(1)} %, principal extents ±${(shape.extents * 100).toFixed(1)} %; ` +
            `${(shape.beyond * 100).toFixed(1)} % beyond 1.15 R95; ${(shape.inner * 100).toFixed(1)} % inside R95/2; shells ${shape.shells.join("/")} (±${(shape.shellsOff * 100).toFixed(0)} %); octants ${shape.octants.join("/")}; ` +
            `ramo centres (biggest first) ${shape.depth.map((d) => d.toFixed(2)).join("/")} R95; intra-ramo ${shape.intra.toFixed(2)} R95; astray ≤ ${(shape.astray * 100).toFixed(1)} % (by plain centre distance ≤ ${(shape.plainAstray * 100).toFixed(1)} %); ` +
            `seam ${shape.seam.toFixed(2)} links (median nearest other ramo, all notes, ${shape.nearest.toFixed(2)})` +
            (loose.length ? `; loose notes at ${loose.map((r) => r.toFixed(2)).join("/")} R` : "")
        );
        expect(secondsOf(ticks)).toBeLessThan(6);
        expect(widest).toBeLessThan(seeded * 3);
        expect(positions.every(Number.isFinite)).toBe(true);
        expect(shape.offset).toBeLessThan(0.05);
        expect(shape.sides).toBeLessThanOrEqual(0.1);
        expect(shape.extents).toBeLessThanOrEqual(0.1);
        expect(shape.beyond).toBeLessThan(0.02);
        expect(shape.inner).toBeGreaterThanOrEqual(0.1);
        expect(shape.inner).toBeLessThanOrEqual(0.22);
        for (const notes of shape.octants) expect(notes).toBeGreaterThan(0);
        expect(shape.shellsOff).toBeLessThanOrEqual(0.35);
        // Ramos as compact as cells of their share of the ball can be: a ball holding a share s of
        // the notes has a mean pairwise distance of 1.03 × ∛s × R, so six ramos of 8 to 18 notes
        // in 71 cannot be under ~0.57 R95 however packed; larger libraries hold it under 0.55.
        expect(shape.intra).toBeLessThan(init.count < 100 ? 0.66 : 0.55);
        // Coherent: a ramo's notes nearer another ramo than their own, the nearness measured to each
        // ramo's body (distance² less the square of the radius its share of the ball would have).
        // By plain centre distance (printed) a big ramo in the middle always has its rim nearer
        // its smaller neighbours' centres.
        expect(shape.astrayBeyondOne).toBeLessThan(0.12);
        // The biggest ramo nearer the middle than the ramos on average.
        const others = shape.depth.slice(1);
        expect(shape.depth[0]!).toBeLessThan(others.reduce((sum, d) => sum + d, 0) / others.length);
        // Thin seams: under 2 link distances in a small library; a large one's topics are dense
        // lumps of their relations, so its ramos meet across a seam of up to ~3 (islands: 6 to 8).
        expect(shape.seam).toBeLessThan(init.count < 1000 ? 2.05 : 3);
        // Outside the ball, beyond its rim ramos (`the notes without a place` holds the rest).
        for (const r of loose) {
          expect(r).toBeGreaterThan(1 + livingPhysicsConfig.loose.shell - 0.01);
          expect(r).toBeLessThan(1.45);
        }
      }
    );

    it.each([
      [2, 74],
      [2, 400],
      [2, 1200],
      [3, 74],
      [3, 400],
      [3, 1200]
    ] as const)(
      "keeps a library of %iD, %i notes centred: its placed notes' centre within 5 % of R95 of the middle (numbers printed)",
      (dims, notes) => {
        const init =
          notes === 74
            ? lensLibrary(dims)
            : library({
                dims,
                notes,
                edges: notes * 3,
                areas: notes > 500 ? 9 : 6,
                clustersPerArea: 5,
                uneven: true
              });
        // The lens's notes with no place (its last area) do not count as placed.
        const none = notes === 74 ? Math.max(...init.clusterArea) : -1;
        const physics = createLivingPhysics(init);
        settle(physics);
        const positions = physics.positions();
        const placed = [...Array(init.count).keys()].filter(
          (i) => init.clusterArea[init.cluster[i]!] !== none
        );
        const mean = [0, 1, 2].map(
          (k) => placed.reduce((sum, i) => sum + positions[i * 3 + k]!, 0) / placed.length
        );
        const radii = placed.map((i) => distance(at(positions, i), mean)).sort((a, b) => a - b);
        const r95 = radii[Math.floor(0.95 * (radii.length - 1))]!;
        const offset = Math.hypot(...mean) / r95;
        console.info(
          `living centre (${dims}D, ${notes} notes): off by ${(offset * 100).toFixed(1)} % of R95`
        );
        expect(offset).toBeLessThan(0.05);
      }
    );
  });

  describe("the notes without a place (cluster -1)", () => {
    /** A library with every `every`-th note taken out of its topic (its relations kept). */
    const withLoose = (init: LivingLayoutInit, every: number): LivingLayoutInit => ({
      ...init,
      cluster: Int32Array.from(init.cluster, (c, i) => (i % every === 3 ? -1 : c))
    });
    const cases = {
      "74 notes (the owner's library)": (dims: LivingDims) => lensLibrary(dims, 0, true),
      "1,200 notes, 9 ramos": (dims: LivingDims) =>
        withLoose(
          library({ dims, notes: 1200, edges: 3400, areas: 9, clustersPerArea: 6, uneven: true }),
          90
        )
    };
    const measure = (init: LivingLayoutInit, positions: Float32Array) => {
      const areaOf = (i: number) => {
        const c = init.cluster[i]!;
        return c >= 0 ? init.clusterArea[c]! : -1;
      };
      const notes = [...Array(init.count).keys()];
      const placed = notes.filter((i) => areaOf(i) >= 0);
      const loose = notes.filter((i) => areaOf(i) < 0);
      const centre = [0, 1, 2].map(
        (k) => placed.reduce((sum, i) => sum + positions[i * 3 + k]!, 0) / placed.length
      );
      const areas = [...new Set(placed.map(areaOf))].map((area) => {
        const members = placed.filter((i) => areaOf(i) === area);
        const middle = [0, 1, 2].map(
          (k) => members.reduce((sum, i) => sum + positions[i * 3 + k]!, 0) / members.length
        );
        const spreads = members
          .map((i) => distance(at(positions, i), middle))
          .sort((a, b) => a - b);
        return { middle, r80: spreads[Math.floor(0.8 * (spreads.length - 1))]! };
      });
      // The nearest any loose note comes to a ramo, in that ramo's R80.
      const keptOut = Math.min(
        ...loose.flatMap((i) => areas.map((a) => distance(at(positions, i), a.middle) / a.r80))
      );
      const unit = (i: number) => {
        const d = [0, 1, 2].map((k) => positions[i * 3 + k]! - centre[k]!);
        const length = Math.hypot(d[0]!, d[1]!, d[2]!);
        return { d: d.map((v) => v / length), length };
      };
      // In the plane: no placed note stands further out than a loose note within 12° of it.
      let behind = 0;
      if (init.dims === 2)
        for (const i of loose) {
          const own = unit(i);
          for (const j of placed) {
            const other = unit(j);
            const facing = own.d[0]! * other.d[0]! + own.d[1]! * other.d[1]!;
            if (facing > Math.cos((12 * Math.PI) / 180) && other.length >= own.length) behind += 1;
          }
        }
      // Spread: the widest empty angle round the plane, or the nearest two on the sphere.
      const angles = loose
        .map((i) => Math.atan2(unit(i).d[1]!, unit(i).d[0]!))
        .sort((a, b) => a - b);
      const widestGap = Math.max(
        ...angles.map(
          (a, k) => (k + 1 < angles.length ? angles[k + 1]! : angles[0]! + 2 * Math.PI) - a
        )
      );
      let nearest = Infinity;
      for (const i of loose)
        for (const j of loose)
          if (i < j) {
            const [p, q] = [unit(i).d, unit(j).d];
            nearest = Math.min(
              nearest,
              Math.acos(Math.min(1, p[0]! * q[0]! + p[1]! * q[1]! + p[2]! * q[2]!))
            );
          }
      const r95 = placed.map((i) => distance(at(positions, i), centre)).sort((a, b) => a - b)[
        Math.floor(0.95 * (placed.length - 1))
      ]!;
      const farthest = Math.max(...loose.map((i) => unit(i).length)) / r95;
      return { loose: loose.length, keptOut, behind, widestGap, nearest, farthest };
    };

    it.each(
      ([2, 3] as const).flatMap((dims) =>
        (Object.keys(cases) as (keyof typeof cases)[]).map((name) => [dims, name] as const)
      )
    )(
      "%iD, %s: outside every ramo, spread round the body, never far, deterministic (numbers printed)",
      { timeout: 60_000 },
      (dims, name) => {
        const init = cases[name](dims);
        const run = () => {
          const physics = createLivingPhysics(init);
          settle(physics);
          return physics.positions();
        };
        const positions = run();
        const m = measure(init, positions);
        console.info(
          `living loose ${dims}D ${name}: ${m.loose} notes; nearest a ramo ${m.keptOut.toFixed(2)} × its R80; ` +
            `widest gap ${((m.widestGap * 180) / Math.PI).toFixed(0)}°, nearest two ${((m.nearest * 180) / Math.PI).toFixed(0)}°; ` +
            `farthest ${m.farthest.toFixed(2)} × the body's R95; placed beyond them ${m.behind}`
        );
        expect(m.loose).toBeGreaterThanOrEqual(3);
        expect(m.keptOut).toBeGreaterThan(1.2);
        expect(m.behind).toBe(0);
        if (dims === 2) expect(m.widestGap).toBeLessThan((2.5 * 2 * Math.PI) / m.loose + 0.2);
        // Evenly over the sphere: k points leave each about √(4π / k) radians.
        else expect(m.nearest).toBeGreaterThan(0.5 * Math.sqrt((4 * Math.PI) / m.loose));
        expect(m.farthest).toBeLessThan(dims === 2 ? 1.6 : 1.7);
        expect(run()).toEqual(positions);
      }
    );
  });

  it.each([2, 3] as const)(
    "drags a hub elastically in %iD: the neighbours lag, swing after the release and rest",
    (dims) => {
      const init = medium(dims);
      const physics = createLivingPhysics(init);
      settle(physics);
      const neighbours = neighboursOf(init);
      const hub = [...neighbours].sort((a, b) => b[1].size - a[1].size || a[0] - b[0])[0]![0];
      const around = [...neighbours.get(hub)!];
      const start = physics.positions().slice();
      const [hx, hy, hz] = at(start, hub);
      physics.grab(hub, hx, hy, hz);
      let trail = 0;
      for (let tick = 1; tick <= 30; tick += 1) {
        const target = [hx + (200 * tick) / 30, hy, hz];
        physics.drag(hub, target[0]!, target[1]!, target[2]!);
        physics.tick();
        trail = Math.max(trail, distance(at(physics.positions(), hub), target));
      }
      let positions = physics.positions();
      const hubMoved = positions[hub * 3]! - hx;
      const along = (i: number, p: Float32Array) => p[i * 3]! - start[i * 3]!;
      const lag =
        around.reduce((sum, n) => sum + along(n, positions) / hubMoved, 0) / around.length;
      physics.release(hub, { x: 0, y: 0, z: 0 }, true);
      // A swing: the distance from the hub passes its final value and comes back.
      const series = around.map(() => [] as number[]);
      const ticks = settle(physics, 2000, (p) =>
        around.forEach((n, k) => series[k]!.push(distance(at(p, n), at(p, hub))))
      );
      positions = physics.positions();
      const swings = series.map((s) => (s.at(-1)! - Math.min(...s)) / s.at(-1)!);
      const swung = swings.filter((swing) => swing >= 0.02 && swing <= 0.25).length;
      console.info(
        `living ${dims}D drag: hub trail ≤ ${trail.toFixed(1)} units at 6.7/tick; neighbours at ${(lag * 100).toFixed(0)} % of the hub; ` +
          `swings ${swings.map((s) => (s * 100).toFixed(0)).join("/")} %; rest ${secondsOf(ticks).toFixed(2)} s after release`
      );
      expect(trail).toBeLessThan(12);
      expect(lag).toBeGreaterThan(0.25);
      expect(lag).toBeLessThan(0.9);
      expect(swung).toBeGreaterThanOrEqual(1);
      expect(secondsOf(ticks)).toBeLessThan(4);
      expect(physics.pinned()).toContain(hub);
    }
  );

  it("leaves a released note exactly where it came to rest, through a reheat", () => {
    const init = medium(2);
    const physics = createLivingPhysics(init);
    settle(physics);
    const [x, y] = at(physics.positions(), 7);
    physics.grab(7, x, y, 0);
    for (let tick = 1; tick <= 20; tick += 1) {
      physics.drag(7, x + tick * 4, y - tick * 2, 0);
      physics.tick();
    }
    physics.release(7, { x: 4, y: -2, z: 0 }, true);
    let restedAt: readonly number[] | null = null;
    for (let tick = 0; tick < 400 && !restedAt; tick += 1) {
      physics.tick();
      if (physics.pinned().includes(7)) restedAt = at(physics.positions(), 7);
    }
    expect(restedAt).not.toBeNull();
    settle(physics);
    physics.reheat();
    for (let tick = 0; tick < 200; tick += 1) physics.tick();
    expect(at(physics.positions(), 7)).toEqual(restedAt);
    // Grabbed again it moves, and is pinned again where it is let go.
    physics.grab(7, restedAt![0]! + 30, restedAt![1]!, 0);
    for (let tick = 0; tick < 30; tick += 1) physics.tick();
    expect(physics.pinned()).not.toContain(7);
    physics.release(7, { x: 0, y: 0, z: 0 }, true);
    settle(physics);
    expect(physics.pinned()).toContain(7);
    expect(at(physics.positions(), 7)[0]).toBeGreaterThan(restedAt![0]! + 20);
    physics.unpin(7);
    expect(physics.pinned()).not.toContain(7);
    expect(physics.atRest()).toBe(false);
  });

  it("throws a note further with velocity, never past the clamp", () => {
    const travel = (velocity: number) => {
      const physics = createLivingPhysics(medium(2));
      settle(physics);
      const [x, y] = at(physics.positions(), 11);
      physics.grab(11, x, y, 0);
      for (let tick = 0; tick < 10; tick += 1) physics.tick();
      const from = at(physics.positions(), 11);
      physics.release(11, { x: velocity, y: 0, z: 0 }, true);
      settle(physics);
      return distance(at(physics.positions(), 11), from);
    };
    const still = travel(0);
    const thrown = travel(6);
    const hurled = travel(1000);
    const retain = 1 - livingForceDefaults.flat.damping;
    const furthest = (livingPhysicsConfig.release.throwMax * retain) / (1 - retain);
    console.info(
      `living throw: v=0 ${still.toFixed(2)}, v=6 ${thrown.toFixed(1)}, v=1000 ${hurled.toFixed(1)} (clamp ${furthest.toFixed(1)}) units`
    );
    expect(still).toBeLessThan(0.5);
    expect(thrown).toBeGreaterThan(still + 10);
    expect(hurled).toBeGreaterThan(thrown);
    expect(hurled).toBeLessThanOrEqual(furthest + 1e-3);
  });

  it("holds a designed picture as an elastic net: still until pulled, home again after", () => {
    const random = generator(5);
    const count = 60;
    const seeds = new Float32Array(count * 3);
    for (let i = 0; i < count; i += 1) {
      seeds[i * 3] = (i % 10) * 40 + random() * 10;
      seeds[i * 3 + 1] = Math.floor(i / 10) * 40 + random() * 10;
    }
    const edges: number[] = [];
    for (let i = 0; i < count; i += 1) {
      if (i % 10 < 9) edges.push(i, i + 1);
      if (i + 10 < count) edges.push(i, i + 10);
    }
    const restLengths = Float32Array.from({ length: edges.length / 2 }, (_, e) =>
      distance(at(seeds, edges[e * 2]!), at(seeds, edges[e * 2 + 1]!))
    );
    const physics = createLivingPhysics({
      dims: 2,
      count,
      seeds,
      cluster: new Int32Array(count).fill(-1),
      clusterArea: new Int32Array(0),
      edges: Uint32Array.from(edges),
      weights: new Float32Array(restLengths.length).fill(1),
      restLengths,
      pins: new Float32Array(0),
      forces: {
        ...livingForceDefaults.flat,
        repulsion: 0,
        gravity: 0,
        cluster: 0,
        collide: 0,
        anchor: 0.5
      },
      start: "live"
    });
    let moved = 0;
    for (let tick = 0; tick < 120; tick += 1) {
      physics.tick();
      const positions = physics.positions();
      for (let i = 0; i < count; i += 1)
        moved = Math.max(moved, distance(at(positions, i), at(seeds, i)));
    }
    expect(moved).toBeLessThan(1e-3);
    const pulled = 24;
    const home = at(seeds, pulled);
    physics.grab(pulled, home[0], home[1], 0);
    for (let tick = 1; tick <= 20; tick += 1) {
      physics.drag(pulled, home[0] + tick * 4, home[1] + tick * 3, 0);
      physics.tick();
    }
    const away = distance(at(physics.positions(), pulled), home);
    const neighbourAway = distance(at(physics.positions(), 25), at(seeds, 25));
    physics.release(pulled, { x: 0, y: 0, z: 0 }, false);
    const ticks = settle(physics);
    const back = distance(at(physics.positions(), pulled), home);
    console.info(
      `living elastic net: still ${moved.toExponential(1)}; pulled ${away.toFixed(0)}, back within ${back.toFixed(3)} in ${secondsOf(ticks).toFixed(2)} s`
    );
    expect(neighbourAway).toBeGreaterThan(5);
    expect(back).toBeLessThan(away * 0.01);
    for (const neighbour of [14, 23, 25, 34])
      expect(distance(at(physics.positions(), neighbour), at(seeds, neighbour))).toBeLessThan(
        away * 0.01
      );
    expect(physics.pinned()).toHaveLength(0);
  });

  it("swings a note pinned at the opening back to its seed, not to its pin, once it is freed", () => {
    const net = elasticNet({ notes: 60, relations: 150, seed: 3 });
    const note = 17;
    const seed = at(net.seeds!, note);
    const pinAt = [seed[0] + 90, seed[1] - 60, 0] as const;
    const physics = createLivingPhysics({
      ...net,
      forces: softNet,
      pins: Float32Array.from([note, ...pinAt])
    });
    expect(at(physics.positions(), note)).toEqual([...pinAt].map(Math.fround));
    // The neighbours lean toward the pinned note; the net comes to rest around it.
    settle(physics);
    physics.unpin(note);
    let overshoot = 0;
    const ticks = settle(physics, 2000, (positions) => {
      // Past home along the pull's line: the swing.
      const [x, y] = at(positions, note);
      const along = ((x - seed[0]) * 90 + (y - seed[1]) * -60) / Math.hypot(90, 60);
      overshoot = Math.max(overshoot, -along);
    });
    const away = Math.hypot(90, 60);
    const back = distance(at(physics.positions(), note), seed);
    console.info(
      `living elastic unpin: freed ${away.toFixed(0)} from its seed, back within ${back.toFixed(2)} in ${secondsOf(ticks).toFixed(2)} s, swung ${overshoot.toFixed(1)} past home`
    );
    expect(back).toBeLessThan(away * 0.01);
    expect(overshoot).toBeGreaterThan(1);
    expect(secondsOf(ticks)).toBeLessThan(2.5);
    expect(physics.pinned()).toHaveLength(0);
  });

  it.each([
    ["soft", 60, 150],
    ["soft", 100, 300],
    ["stiff", 60, 150],
    ["stiff", 100, 300]
  ] as const)(
    "stills a %s elastic net of %i notes and %i relations within 2.5 s of a release, without creeping (times printed)",
    (kind, notes, relations) => {
      const forces = kind === "soft" ? softNet : stiffNet;
      const rows: string[] = [];
      for (const pinIt of [true, false]) {
        const net = elasticNet({ notes, relations, seed: 7 });
        const physics = createLivingPhysics({ ...net, forces });
        // The best-connected note, pulled 150 units in half a second.
        const degree = new Uint32Array(notes);
        for (const note of net.edges) degree[note]! += 1;
        const pulled = degree.indexOf(Math.max(...degree));
        const [x, y] = at(physics.positions(), pulled);
        physics.grab(pulled, x, y, 0);
        for (let tick = 1; tick <= 30; tick += 1) {
          physics.drag(pulled, x + tick * 4, y + tick * 3, 0);
          physics.tick();
        }
        physics.release(pulled, { x: 2, y: 1, z: 0 }, pinIt);
        let previous = physics.positions().slice();
        let lastMove = 0;
        let rest = 0;
        for (let tick = 1; tick <= 400; tick += 1) {
          const atRest = physics.tick();
          const positions = physics.positions();
          let moved = 0;
          for (let i = 0; i < notes; i += 1)
            moved = Math.max(moved, distance(at(positions, i), at(previous, i)));
          if (moved > 0.1) lastMove = tick;
          previous = positions.slice();
          if (atRest && !rest) rest = tick;
          if (rest && tick > rest + 60) break;
        }
        rows.push(
          `${pinIt ? "left in place" : "let go"}: still ${secondsOf(lastMove).toFixed(2)} s, at rest ${secondsOf(rest).toFixed(2)} s`
        );
        expect(secondsOf(lastMove)).toBeLessThan(2.5);
        expect(rest).toBeGreaterThan(0);
        expect(secondsOf(rest)).toBeLessThan(2.5);
        expect(physics.atRest()).toBe(true);
        expect(Array.from(physics.pinned())).toEqual(pinIt ? [pulled] : []);
      }
      console.info(`living elastic rest (${kind}, ${notes}/${relations}): ${rows.join("; ")}`);
    }
  );

  it("softens an elastic net's neighbourhood only while a note is held: no jump at the grab, the anchor-0 library untouched (shares printed)", () => {
    const net = elasticNet({ notes: 100, relations: 300, seed: 7 });
    const degree = new Uint32Array(net.count);
    for (const note of net.edges) degree[note]! += 1;
    const pulled = degree.indexOf(Math.max(...degree));
    const neighbours = neighboursOf(net).get(pulled)!;
    const follow = (share: number) => {
      const elastic = livingPhysicsConfig.elastic as { heldAnchorShare: number };
      const kept = elastic.heldAnchorShare;
      elastic.heldAnchorShare = share;
      try {
        const physics = createLivingPhysics(net);
        const [x, y] = at(physics.positions(), pulled);
        physics.grab(pulled, x, y, 0);
        // A grab on the spot moves nothing, softened or not.
        for (let tick = 0; tick < 10; tick += 1) physics.tick();
        let moved = 0;
        for (let i = 0; i < net.count; i += 1)
          moved = Math.max(moved, distance(at(physics.positions(), i), at(net.seeds, i)));
        expect(moved).toBeLessThan(1e-4);
        for (let tick = 1; tick <= 30; tick += 1) {
          physics.drag(pulled, x + tick * 4, y, 0);
          physics.tick();
        }
        const p = physics.positions();
        const by = p[pulled * 3]! - x;
        return (
          [...neighbours].reduce((sum, n) => sum + (p[n * 3]! - net.seeds[n * 3]!) / by, 0) /
          neighbours.size
        );
      } finally {
        elastic.heldAnchorShare = kept;
      }
    };
    const firm = follow(1);
    const soft = follow(livingPhysicsConfig.elastic.heldAnchorShare);
    // The free simulation never reads the elastic net's softness.
    const library = (share: number) => {
      const elastic = livingPhysicsConfig.elastic as { heldAnchorShare: number };
      const kept = elastic.heldAnchorShare;
      elastic.heldAnchorShare = share;
      try {
        const physics = createLivingPhysics(medium(2));
        settle(physics);
        const [x, y] = at(physics.positions(), 7);
        physics.grab(7, x, y, 0);
        physics.drag(7, x + 60, y, 0);
        for (let tick = 0; tick < 20; tick += 1) physics.tick();
        physics.release(7, { x: 0, y: 0, z: 0 }, true);
        settle(physics);
        return Array.from(physics.positions());
      } finally {
        elastic.heldAnchorShare = kept;
      }
    };
    console.info(
      `living elastic softness: neighbours follow ${(firm * 100).toFixed(0)} % with firm anchors, ${(soft * 100).toFixed(0)} % softened`
    );
    expect(soft).toBeGreaterThan(firm * 1.5);
    expect(library(0.05)).toEqual(library(1));
  });

  it("fixes the opening's pins from the first tick, and frees them on unpin", () => {
    const init = { ...medium(3), pins: Float32Array.from([3, 500, -20, 40, 9, 0, 0, 0]) };
    const physics = createLivingPhysics(init);
    expect(Array.from(physics.pinned())).toEqual([3, 9]);
    for (let tick = 0; tick < 50; tick += 1) {
      physics.tick();
      expect(at(physics.positions(), 3)).toEqual([500, -20, 40]);
    }
    physics.unpin(null);
    expect(physics.pinned()).toHaveLength(0);
    for (let tick = 0; tick < 50; tick += 1) physics.tick();
    expect(at(physics.positions(), 3)).not.toEqual([500, -20, 40]);
  });

  it("never rests while a note is held, and always rests after", () => {
    const physics = createLivingPhysics({ ...medium(2), start: "rest" });
    expect(physics.alpha()).toBe(0);
    expect(physics.atRest()).toBe(true);
    const [x, y] = at(physics.positions(), 1);
    physics.grab(1, x + 50, y, 0);
    for (let tick = 0; tick < 600; tick += 1) expect(physics.tick()).toBe(false);
    physics.release(1, { x: 0, y: 0, z: 0 }, false);
    expect(secondsOf(settle(physics))).toBeLessThan(6);
  });

  it("refuses an opening whose arrays disagree, and a note out of range", () => {
    const init = medium(2);
    expect(() => createLivingPhysics({ ...init, weights: new Float32Array(3) })).toThrow();
    expect(() =>
      createLivingPhysics({
        ...init,
        edges: Uint32Array.from([0, 9999]),
        weights: new Float32Array(1)
      })
    ).toThrow();
    expect(() => createLivingPhysics({ ...init, seeds: new Float32Array(5) })).toThrow();
    expect(() =>
      createLivingPhysics({ ...init, pins: Float32Array.from([400, 0, 0, 0]) })
    ).toThrow();
    expect(() => createLivingPhysics(init).grab(300, 0, 0, 0)).toThrow();
  });

  it("ticks a large library within budget (numbers printed)", { timeout: 120_000 }, () => {
    const rows: string[] = [];
    const measure = (dims: LivingDims, notes: number, edges: number, ticks: number) => {
      const physics = createLivingPhysics(
        library({ dims, notes, edges, areas: 12, clustersPerArea: 20 })
      );
      for (let tick = 0; tick < 3; tick += 1) physics.tick();
      const started = performance.now();
      for (let tick = 0; tick < ticks; tick += 1) physics.tick();
      const mean = (performance.now() - started) / ticks;
      rows.push(`${notes} notes / ${edges} relations, ${dims}D: ${mean.toFixed(2)} ms a tick`);
      return mean;
    };
    const flat5k = measure(2, 5000, 15000, 40);
    const globe5k = measure(3, 5000, 15000, 40);
    const flat20k = measure(2, 20000, 60000, 10);
    const globe20k = measure(3, 20000, 60000, 10);
    console.info(`living physics tick times:\n  ${rows.join("\n  ")}`);
    // Generous ceilings: a loaded CI machine runs several test files at once.
    expect(flat5k).toBeLessThan(40);
    expect(globe5k).toBeLessThan(60);
    expect(flat20k).toBeLessThan(200);
    expect(globe20k).toBeLessThan(300);
  });

  describe("a dropped note lands exactly where the pointer let go", () => {
    /** A settled opening (or a still net), its note 7, and where it stands. */
    const opening = (kind: "2D" | "3D" | "net") => {
      const init =
        kind === "net"
          ? elasticNet({ notes: 60, relations: 150, seed: 7 })
          : medium(kind === "3D" ? 3 : 2);
      const physics = createLivingPhysics(init);
      if (kind !== "net") settle(physics);
      return { physics, start: at(physics.positions(), 7), dims: init.dims };
    };
    /** Drags note 7 by `(dx, dy, dz)` in `ticks` even steps; the last target. */
    const drag = (
      physics: LivingPhysics,
      start: readonly number[],
      delta: readonly [number, number, number],
      ticks: number
    ) => {
      physics.grab(7, start[0]!, start[1]!, start[2]!);
      let target = [...start];
      for (let tick = 1; tick <= ticks; tick += 1) {
        target = start.map((v, k) => v + (delta[k]! * tick) / ticks);
        physics.drag(7, target[0]!, target[1]!, target[2]!);
        physics.tick();
      }
      return target;
    };
    const exactly = (positions: Float32Array, expected: readonly number[], dims: number) => {
      const got = at(positions, 7);
      for (let k = 0; k < dims; k += 1)
        expect(Math.abs(got[k]! - Math.fround(expected[k]!))).toBeLessThanOrEqual(1e-6);
    };

    it.each(["2D", "3D", "net"] as const)(
      "%s: slow, fast and thrown drops end on the pointer's last target (plus the glide), with an elastic arrival (numbers printed)",
      (kind) => {
        const rows: string[] = [];
        // Slow: 60 ticks for 90 units, the note already at the pointer.
        {
          const { physics, start, dims } = opening(kind);
          const target = drag(physics, start, [90, -40, dims === 3 ? 30 : 0], 60);
          physics.release(7, { x: 0, y: 0, z: 0 }, true);
          const ticks = settle(physics);
          exactly(physics.positions(), target, dims);
          expect(physics.pinned()).toContain(7);
          rows.push(`slow: rest ${secondsOf(ticks).toFixed(2)} s`);
        }
        // Fast: 300 units in 2 ticks, let go with no velocity: far behind the pointer at the release.
        {
          const { physics, start, dims } = opening(kind);
          const target = drag(physics, start, [300, 0, 0], 2);
          const behind = target[0]! - at(physics.positions(), 7)[0]!;
          physics.release(7, { x: 0, y: 0, z: 0 }, true);
          let past = 0;
          const ticks = settle(physics, 2000, (p) => {
            past = Math.max(past, p[7 * 3]! - target[0]!);
          });
          exactly(physics.positions(), target, dims);
          const overshoot = past / behind;
          rows.push(
            `fast: ${behind.toFixed(0)} behind at the release, overshoot ${(overshoot * 100).toFixed(1)} %, rest ${secondsOf(ticks).toFixed(2)} s`
          );
          expect(behind).toBeGreaterThan(100);
          expect(overshoot).toBeGreaterThan(0.02);
          expect(overshoot).toBeLessThan(0.2);
          expect(secondsOf(ticks)).toBeLessThan(2);
        }
        // Thrown: the landing is the last target carried on by the clamped throw × the glide.
        {
          const { physics, start, dims } = opening(kind);
          const target = drag(physics, start, [60, 30, 0], 6);
          const throwAt = { x: 30, y: 0, z: 0 };
          physics.release(7, throwAt, true);
          const ticks = settle(physics);
          const { throwMax, glide } = livingPhysicsConfig.release;
          exactly(
            physics.positions(),
            [target[0]! + throwMax * glide, target[1]!, target[2]!],
            dims
          );
          rows.push(
            `thrown: +${(throwMax * glide).toFixed(0)} units, rest ${secondsOf(ticks).toFixed(2)} s`
          );
          expect(secondsOf(ticks)).toBeLessThan(2);
        }
        console.info(`living landing (${kind}): ${rows.join("; ")}`);
      }
    );

    it("takes a note grabbed again while landing from where it is, and lands it at the new place", () => {
      const { physics, start } = opening("2D");
      const target = drag(physics, start, [300, 0, 0], 2);
      physics.release(7, { x: 0, y: 0, z: 0 }, true);
      physics.tick();
      const midway = at(physics.positions(), 7);
      expect(midway[0]).toBeLessThan(target[0]! - 10);
      physics.grab(7, midway[0], midway[1], 0);
      expect(at(physics.positions(), 7)).toEqual(midway);
      expect(physics.pinned()).not.toContain(7);
      physics.drag(7, midway[0], midway[1] + 50, 0);
      for (let tick = 0; tick < 40; tick += 1) physics.tick();
      physics.release(7, { x: 0, y: 0, z: 0 }, true);
      settle(physics);
      expect(at(physics.positions(), 7)).toEqual([midway[0], midway[1] + 50, 0].map(Math.fround));
      // Let go freely, a note rejoins the forces and is never pinned.
      physics.grab(7, midway[0], midway[1] + 50, 0);
      physics.drag(7, midway[0] + 40, midway[1], 0);
      for (let tick = 0; tick < 10; tick += 1) physics.tick();
      physics.release(7, { x: 0, y: 0, z: 0 }, false);
      settle(physics);
      expect(physics.pinned()).not.toContain(7);
    });
  });

  it.each([2, 3] as const)(
    "swings a dragged hub's neighbours in %iD: they trail, pass their rest once or twice, and the far notes stay (numbers printed)",
    (dims) => {
      const init = medium(dims);
      const physics = createLivingPhysics(init);
      settle(physics);
      const neighbours = neighboursOf(init);
      const hub = [...neighbours].sort((a, b) => b[1].size - a[1].size || a[0] - b[0])[0]![0];
      const around = [...neighbours.get(hub)!];
      const hops = new Map([[hub, 0]]);
      for (let frontier = [hub], hop = 1; frontier.length; hop += 1) {
        const next: number[] = [];
        for (const note of frontier)
          for (const other of neighbours.get(note) ?? [])
            if (!hops.has(other)) {
              hops.set(other, hop);
              next.push(other);
            }
        frontier = next;
      }
      const start = physics.positions().slice();
      const [hx, hy, hz] = at(start, hub);
      // Far: more than three relations from the hub, and off its path by more than the room a
      // travelling note makes (`hand.room`) plus two link distances.
      const offPath = (i: number) => {
        const [x, y, z] = at(start, i);
        const along = Math.min(200, Math.max(0, x - hx));
        return Math.hypot(x - hx - along, y - hy, z - hz);
      };
      const clear = (livingPhysicsConfig.hand.room + 2) * init.forces.linkDistance;
      const far = [...Array(init.count).keys()].filter(
        (i) => (hops.get(i) ?? Infinity) > 3 && offPath(i) > clear
      );
      physics.grab(hub, hx, hy, hz);
      let farMoved = 0;
      const watchFar = (p: Float32Array) => {
        for (const i of far) farMoved = Math.max(farMoved, distance(at(p, i), at(start, i)));
      };
      const dragged = around.map(() => [] as Float32Array[]);
      for (let tick = 1; tick <= 30; tick += 1) {
        physics.drag(hub, hx + (200 * tick) / 30, hy, hz);
        physics.tick();
        const p = physics.positions();
        around.forEach((n, k) => dragged[k]!.push(p.slice(n * 3, n * 3 + 3)));
        watchFar(p);
      }
      const released = physics.positions().slice();
      const hubMoved = released[hub * 3]! - hx;
      const trail =
        around.reduce((sum, n) => sum + (released[n * 3]! - start[n * 3]!) / hubMoved, 0) /
        around.length;
      physics.release(hub, { x: 0, y: 0, z: 0 }, true);
      const paths = around.map(() => [] as Float32Array[]);
      const ticks = settle(physics, 2000, (p) => {
        around.forEach((n, k) => paths[k]!.push(p.slice(n * 3, n * 3 + 3)));
        watchFar(p);
      });
      // Along each neighbour's own way, from where it stood before the drag to where it rests: how
      // far it passed its rest (a share of the way), and how often it turned after the release.
      const swings: number[] = [];
      let turnsMost = 0;
      around.forEach((n, k) => {
        const from = at(start, n);
        const rest = at(physics.positions(), n);
        const way = rest.map((v, c) => v - from[c]!);
        const length2 = way.reduce((sum, v) => sum + v * v, 0);
        if (length2 < (200 * 0.1) ** 2) return;
        const progress = [...dragged[k]!, ...paths[k]!].map(
          (p) => way.reduce((sum, v, c) => sum + v * (p[c]! - from[c]!), 0) / length2
        );
        swings.push(Math.max(0, Math.max(...progress) - 1));
        let turns = 0;
        let extreme = progress[30]!;
        let rising = true;
        for (const value of progress.slice(30)) {
          if (rising ? value > extreme : value < extreme) extreme = value;
          else if (Math.abs(value - extreme) > 0.02) {
            turns += 1;
            rising = !rising;
            extreme = value;
          }
        }
        turnsMost = Math.max(turnsMost, turns);
      });
      const sorted = [...swings].sort((a, b) => a - b);
      const median = sorted[Math.floor((sorted.length - 1) / 2)]!;
      console.info(
        `living ${dims}D swing: neighbours trail at ${(trail * 100).toFixed(0)} % of the hub; overshoots ${sorted.map((v) => (v * 100).toFixed(0)).join("/")} % (median ${(median * 100).toFixed(0)} %); ` +
          `most turns after the release ${turnsMost}; rest ${secondsOf(ticks).toFixed(2)} s after release; ${far.length} notes > 3 hops and off the path moved ≤ ${farMoved.toFixed(2)} (${((farMoved / 200) * 100).toFixed(2)} % of the pull)`
      );
      expect(trail).toBeGreaterThan(0.4);
      expect(trail).toBeLessThan(0.7);
      expect(swings.length).toBeGreaterThanOrEqual(5);
      expect(median).toBeGreaterThan(0.06);
      expect(median).toBeLessThan(0.2);
      expect(sorted.at(-1)!).toBeLessThan(0.35);
      // Once or twice past and back (two turns a swing), then still.
      expect(turnsMost).toBeLessThanOrEqual(4);
      expect(secondsOf(ticks)).toBeLessThan(3.5);
      expect(farMoved).toBeLessThan(200 * 0.02);
    }
  );

  it.each([
    [2, 0],
    [3, 0],
    [2, 40],
    [3, 40]
  ] as const)(
    "keeps the ramos of a small library in %iD (with %i more relations across them) each its own compact lump: apart on the flat picture, packed side by side in the globe (numbers printed)",
    (dims, extra) => {
      const init = lensLibrary(dims, extra);
      const physics = createLivingPhysics(init);
      settle(physics);
      const positions = physics.positions();
      let across = 0;
      for (let e = 0; e < init.edges.length; e += 2)
        if (init.areaOf(init.edges[e]!) !== init.areaOf(init.edges[e + 1]!)) across += 1;
      const ramos = new Map<number, number[]>();
      for (let i = 0; i < init.count; i += 1) {
        const area = init.areaOf(i);
        ramos.set(area, [...(ramos.get(area) ?? []), i]);
      }
      // A ramo's radius: the 80th percentile of its notes' distances to its centre.
      const shape = [...ramos].map(([area, notes]) => {
        const centre = [0, 1, 2].map(
          (k) => notes.reduce((sum, i) => sum + positions[i * 3 + k]!, 0) / notes.length
        );
        const distances = notes
          .map((i) => distance(at(positions, i), centre))
          .sort((a, b) => a - b);
        return {
          area,
          notes: notes.length,
          centre,
          radius: distances[Math.floor(0.8 * (notes.length - 1))]!
        };
      });
      let closest = Infinity;
      for (const [k, a] of shape.entries())
        for (const b of shape.slice(k + 1))
          closest = Math.min(closest, distance(a.centre, b.centre) / (a.radius + b.radius));
      const grows = (n: number) => (dims === 2 ? Math.sqrt(n) : Math.cbrt(n));
      const widest = Math.max(
        ...shape.map((ramo) => ramo.radius / (init.forces.linkDistance * grows(ramo.notes)))
      );
      console.info(
        `living ramos (${dims}D, ${((across / (init.edges.length / 2)) * 100).toFixed(0)} % of ${init.edges.length / 2} relations across): ` +
          `closest pair ${closest.toFixed(2)}× their radii's sum apart; widest ramo ${widest.toFixed(2)} link distances × ${dims === 2 ? "√n" : "∛n"}`
      );
      if (dims === 2) expect(closest).toBeGreaterThanOrEqual(1.15);
      // In the globe neighbouring ramos touch (their 80th-percentile balls overlap a little) but
      // never sit inside one another.
      else {
        expect(closest).toBeGreaterThan(0.4);
        expect(closest).toBeLessThan(1);
      }
      expect(widest).toBeLessThan(dims === 2 ? 1 : 1.5);
    }
  );
});
