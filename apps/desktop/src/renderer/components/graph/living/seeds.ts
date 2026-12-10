import type { LivingDims } from "./contract";
import { livingPhysicsConfig } from "./physics-config";

/**
 * Deterministic starting places for the living graph: areas spread by their mass on a phyllotaxis
 * disc (2D) or through a ball (3D, a cumulative-mass spiral in volume), the biggest in the middle;
 * clusters around their area's centre; notes around their cluster's centre. A good seed is most of a calm opening: the
 * forces only refine it. The same input always gives the same output (no randomness).
 */

const golden = Math.PI * (3 - Math.sqrt(5));

/**
 * A fixed number in [0, 1) for one note (`a`) or one pair (`a`, `b`, in either order) and a salt:
 * the deterministic variety that keeps a settled picture organic (no lattice, no ring of equal
 * radii) without a random number. A 32-bit integer mix (lowbias32).
 */
export function livingHash(a: number, b = -1, salt = 0): number {
  let h =
    (Math.min(a, b < 0 ? a : b) * 0x9e3779b1) ^ (Math.max(a, b) * 0x85ebca77) ^ (salt * 0xc2b2ae3d);
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d);
  h ^= h >>> 15;
  h = Math.imul(h, 0x846ca68b);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

export interface LivingSeedInput {
  dims: LivingDims;
  count: number;
  cluster: Int32Array;
  clusterArea: Int32Array;
  linkDistance: number;
}

/**
 * The radius of the optional shell force (`forces.shell > 0` only; the globe's default is 0, a
 * filled ball): notes on a shell keep a density, so it grows as √n.
 */
export function livingShellRadius(count: number, linkDistance: number): number {
  return linkDistance * livingPhysicsConfig.seeds.shellRadius * Math.sqrt(Math.max(count, 16));
}

/**
 * The radius of the globe's seed ball for `count` notes: a ball holds notes by volume, so it grows
 * as ∛n. The forces then draw a large library tighter (gravity is linear, repulsion has a reach):
 * the settled ball's 95th-percentile radius is about 3.4 link distances × n^0.2 at the defaults.
 */
export function livingBallRadius(count: number, linkDistance: number): number {
  const { ballSpacing, clusterGap, areaGap } = livingPhysicsConfig.seeds;
  return linkDistance * ballSpacing * clusterGap * areaGap * Math.cbrt(Math.max(count, 1));
}

interface Group {
  key: number;
  size: number;
  members: number[];
}

/** Groups by key, the biggest first (ties by key, so the order never depends on input order). */
function groupsBySize(keys: Iterable<[member: number, key: number]>): Group[] {
  const byKey = new Map<number, Group>();
  for (const [member, key] of keys) {
    let group = byKey.get(key);
    if (!group) byKey.set(key, (group = { key, size: 0, members: [] }));
    group.members.push(member);
    group.size += 1;
  }
  return [...byKey.values()].sort((a, b) => b.size - a.size || a.key - b.key);
}

/** Cumulative-mass phyllotaxis: item k sits where a disc holding the mass before it ends. */
function spiral(masses: readonly number[], scale: number, turn: number): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  let before = 0;
  masses.forEach((mass, k) => {
    const radius = scale * Math.sqrt(before + mass / 2);
    const angle = turn + k * golden;
    out.push([Math.cos(angle) * radius, Math.sin(angle) * radius]);
    before += mass;
  });
  return out;
}

/**
 * Directions spread evenly over the sphere for every prefix of `k` (the R2 low-discrepancy sequence
 * mapped to equal-area latitude and longitude): the first few already face all ways.
 */
const r2a = 1 / 1.324717957244746;
const r2b = r2a * r2a;
function direction(k: number): [number, number, number] {
  const h = 2 * ((0.5 + r2a * k) % 1) - 1;
  const turn = 2 * Math.PI * ((0.5 + r2b * k) % 1);
  const ring = Math.sqrt(Math.max(0, 1 - h * h));
  return [Math.cos(turn) * ring, h, Math.sin(turn) * ring];
}

/**
 * Cumulative-mass ball: the first item at the middle, item k in the shell between the balls holding
 * the mass before it and the mass with it (equal volume per unit of mass).
 */
function ballSpiral(
  masses: readonly number[],
  scale: number,
  turn: number
): Array<[number, number, number]> {
  const out: Array<[number, number, number]> = [];
  let before = 0;
  masses.forEach((mass, k) => {
    const radius = k === 0 ? 0 : scale * Math.cbrt(before + mass / 2);
    const [x, y, z] = direction(k + turn);
    out.push([x * radius, y * radius, z * radius]);
    before += mass;
  });
  return out;
}

/** `count * 3` numbers; in two dimensions every `z` is 0. */
export function livingSeeds(input: LivingSeedInput): Float32Array {
  const { dims, count, cluster, clusterArea, linkDistance } = input;
  const config = livingPhysicsConfig.seeds;
  const spacing = linkDistance * config.spacing;
  const out = new Float32Array(count * 3);
  const areaCount = clusterArea.length;

  const clusterOf = (note: number) => {
    const value = cluster[note] ?? -1;
    return value >= 0 && value < clusterArea.length ? value : -1;
  };
  // Clusters without an area travel together as one group of their own after the real areas.
  const areaOf = (clusterIndex: number) => {
    const value = clusterArea[clusterIndex] ?? -1;
    return value >= 0 ? value : areaCount;
  };

  const clusters = groupsBySize(
    (function* () {
      for (let note = 0; note < count; note += 1) {
        const value = clusterOf(note);
        if (value >= 0) yield [note, value] as [number, number];
      }
    })()
  );
  const areas = groupsBySize(clusters.map((group, index) => [index, areaOf(group.key)]));
  for (const area of areas)
    area.size = area.members.reduce((sum, member) => sum + clusters[member]!.size, 0);
  areas.sort((a, b) => b.size - a.size || a.key - b.key);
  for (const area of areas)
    area.members.sort(
      (a, b) => clusters[b]!.size - clusters[a]!.size || clusters[a]!.key - clusters[b]!.key
    );

  const orphans: number[] = [];
  for (let note = 0; note < count; note += 1) if (clusterOf(note) < 0) orphans.push(note);
  let outer = 0;

  if (dims === 2) {
    const areaCentres = spiral(
      areas.map((area) => area.size),
      spacing * config.clusterGap * config.areaGap,
      0
    );
    areas.forEach((area, a) => {
      const [ax, ay] = areaCentres[a]!;
      const clusterCentres = spiral(
        area.members.map((member) => clusters[member]!.size),
        spacing * config.clusterGap,
        a * 1.3
      );
      area.members.forEach((member, c) => {
        const [cx, cy] = clusterCentres[c]!;
        const notes = spiral(
          clusters[member]!.members.map(() => 1),
          spacing,
          c * 0.7
        );
        clusters[member]!.members.forEach((note, i) => {
          // The spiral's lattice, shaken by up to `jitter` spacings: the forces never see a pattern.
          const x =
            ax + cx + notes[i]![0] + (livingHash(note, -1, 1) - 0.5) * spacing * config.jitter;
          const y =
            ay + cy + notes[i]![1] + (livingHash(note, -1, 2) - 0.5) * spacing * config.jitter;
          out[note * 3] = x;
          out[note * 3 + 1] = y;
          outer = Math.max(outer, Math.hypot(x, y));
        });
      });
    });
    const ring = Math.max(outer, spacing * 4) * config.orphanRing;
    orphans.forEach((note, i) => {
      const angle = i * golden;
      const radius = ring + spacing * ((i * 0.618034) % 1);
      out[note * 3] = Math.cos(angle) * radius;
      out[note * 3 + 1] = Math.sin(angle) * radius;
    });
    return out;
  }

  // The globe is a full ball: the biggest area in the middle, the rest outward by cumulative mass;
  // each area's clusters in a small ball of their own around its centre; notes in a ball around
  // their cluster's centre. Every level keeps one volume per note, so the whole is a rounded ball.
  const gap = linkDistance * config.ballSpacing;
  const areaCentres = ballSpiral(
    areas.map((area) => area.size),
    gap * config.clusterGap * config.areaGap,
    0
  );
  areas.forEach((area, a) => {
    const [ax, ay, az] = areaCentres[a]!;
    const clusterCentres = ballSpiral(
      area.members.map((member) => clusters[member]!.size),
      gap * config.clusterGap,
      a * 7
    );
    area.members.forEach((member, c) => {
      const [p, q, r] = clusterCentres[c]!;
      const cx = ax + p;
      const cy = ay + q;
      const cz = az + r;
      const members = clusters[member]!.members;
      members.forEach((note, i) => {
        const radius = gap * Math.cbrt(i + 0.5);
        const h = 1 - (2 * (i + 0.5)) / members.length;
        const ring = Math.sqrt(Math.max(0, 1 - h * h));
        const turn = i * golden + c;
        const shake = (salt: number) => (livingHash(note, -1, salt) - 0.5) * gap * config.jitter;
        const x = cx + Math.cos(turn) * ring * radius + shake(1);
        const y = cy + h * radius + shake(2);
        const z = cz + Math.sin(turn) * ring * radius + shake(3);
        out[note * 3] = x;
        out[note * 3 + 1] = y;
        out[note * 3 + 2] = z;
        outer = Math.max(outer, Math.hypot(x, y, z));
      });
    });
  });
  // The loose notes fill a thin layer just beyond the ball, evenly by volume.
  const inner = Math.max(outer, livingBallRadius(Math.max(orphans.length, 1), linkDistance));
  const ring = inner * config.orphanRing;
  orphans.forEach((note, i) => {
    const share = (0.5 + i * 0.618034) % 1;
    const radius = Math.cbrt(inner ** 3 + share * (ring ** 3 - inner ** 3));
    const [x, y, z] = direction(i);
    out[note * 3] = x * radius;
    out[note * 3 + 1] = y * radius;
    out[note * 3 + 2] = z * radius;
  });
  return out;
}
