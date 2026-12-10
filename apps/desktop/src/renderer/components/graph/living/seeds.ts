import type { LivingDims } from "./contract";
import { livingPhysicsConfig } from "./physics-config";

/**
 * Deterministic starting places for the living graph. Flat: areas spread by their mass on a
 * phyllotaxis disc, the biggest in the middle; clusters around their area's centre; notes around
 * their cluster's centre. Globe: one evenly filled ball shared out into adjacent cells, an area's
 * cell into its clusters' cells (the biggest area nearest the middle). A good seed is most of a calm
 * opening: the forces only refine it. The same input always gives the same output (no randomness).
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
 * The globe's ball radius R for `placed` notes with a place (`globe.radius` link distances ×
 * ∛placed): a ball holds notes by volume, so it grows as ∛n, and at 1.05 a note has (1.7 link
 * distances)³ of room. The seeds fill it, the physics keeps the placed notes filling it evenly and
 * the notes without a place outside it (`looseForce`); the settled ball's 95th-percentile radius
 * is ~0.99 R (what the scene's fit frames).
 */
export function livingGlobeRadius(placed: number, linkDistance: number): number {
  return linkDistance * livingPhysicsConfig.globe.radius * Math.cbrt(Math.max(placed, 1));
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
export function livingDirection(k: number): [number, number, number] {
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
    const [x, y, z] = livingDirection(k + turn);
    out.push([x * radius, y * radius, z * radius]);
    before += mass;
  });
  return out;
}

function centreOf(places: Float64Array, spots: readonly number[]): [number, number, number] {
  const centre: [number, number, number] = [0, 0, 0];
  for (const spot of spots)
    for (let k = 0; k < 3; k += 1) centre[k]! += places[spot * 3 + k]! / Math.max(spots.length, 1);
  return centre;
}

/**
 * `count` sites spread through `spots` (farthest-point sampling from the spot nearest their centre),
 * so the first, biggest group gets the middle and the others spread out around it.
 */
function spreadSites(
  places: Float64Array,
  spots: readonly number[],
  count: number
): Array<[number, number, number]> {
  const sites: Array<[number, number, number]> = [];
  if (spots.length === 0) return Array.from({ length: count }, () => [0, 0, 0]);
  const [cx, cy, cz] = centreOf(places, spots);
  const near = new Float64Array(spots.length).fill(Infinity);
  let next = 0;
  let best = Infinity;
  spots.forEach((spot, i) => {
    const d = Math.hypot(
      places[spot * 3]! - cx,
      places[spot * 3 + 1]! - cy,
      places[spot * 3 + 2]! - cz
    );
    if (d < best) [best, next] = [d, i];
  });
  for (let s = 0; s < count; s += 1) {
    const spot = spots[next]!;
    const site: [number, number, number] = [
      places[spot * 3]!,
      places[spot * 3 + 1]!,
      places[spot * 3 + 2]!
    ];
    sites.push(site);
    let far = -1;
    spots.forEach((other, i) => {
      const d = Math.hypot(
        places[other * 3]! - site[0],
        places[other * 3 + 1]! - site[1],
        places[other * 3 + 2]! - site[2]
      );
      if (d < near[i]!) near[i] = d;
      if (near[i]! > far) [far, next] = [near[i]!, i];
    });
  }
  return sites;
}

/**
 * Shares `spots` out to groups of the given sizes as adjacent, compact cells around `sites` (a power
 * diagram whose weights are tuned until each cell holds about its share, its sites then moved to
 * their cells' centres; a last pass gives each group exactly its size, the spots that care most
 * first). Exact and deterministic.
 */
function shareOut(
  places: Float64Array,
  spots: readonly number[],
  start: ReadonlyArray<readonly [number, number, number]>,
  sizes: readonly number[]
): number[][] {
  const groups = sizes.length;
  if (groups <= 1) return [[...spots]];
  const sites = start.map((site) => [...site]);
  const weight = new Float64Array(groups);
  const [cx, cy, cz] = centreOf(places, spots);
  let spread = 0;
  for (const spot of spots)
    spread +=
      (places[spot * 3]! - cx) ** 2 +
      (places[spot * 3 + 1]! - cy) ** 2 +
      (places[spot * 3 + 2]! - cz) ** 2;
  spread /= Math.max(spots.length, 1);
  const cost = (spot: number, g: number) =>
    (places[spot * 3]! - sites[g]![0]!) ** 2 +
    (places[spot * 3 + 1]! - sites[g]![1]!) ** 2 +
    (places[spot * 3 + 2]! - sites[g]![2]!) ** 2 -
    weight[g]!;
  const nearest = (spot: number) => {
    let best = 0;
    for (let g = 1; g < groups; g += 1) if (cost(spot, g) < cost(spot, best)) best = g;
    return best;
  };
  const held = new Float64Array(groups);
  for (let round = 0; round < 3; round += 1) {
    for (let step = 0; step < 12; step += 1) {
      held.fill(0);
      for (const spot of spots) held[nearest(spot)]! += 1;
      for (let g = 0; g < groups; g += 1)
        weight[g]! += ((sizes[g]! - held[g]!) / Math.max(sizes[g]!, 1)) * spread * 0.3;
    }
    const sums = new Float64Array(groups * 4);
    for (const spot of spots) {
      const g = nearest(spot);
      for (let k = 0; k < 3; k += 1) sums[g * 4 + k]! += places[spot * 3 + k]!;
      sums[g * 4 + 3]! += 1;
    }
    for (let g = 0; g < groups; g += 1)
      if (sums[g * 4 + 3]! > 0)
        for (let k = 0; k < 3; k += 1) sites[g]![k] = sums[g * 4 + k]! / sums[g * 4 + 3]!;
  }
  // Exactly the sizes: the spots with most to lose (the gap to their second choice) go first.
  const order = spots.map((spot) => {
    const costs = Array.from({ length: groups }, (_, g) => cost(spot, g)).sort((a, b) => a - b);
    return { spot, regret: costs[1]! - costs[0]! };
  });
  order.sort((a, b) => b.regret - a.regret || a.spot - b.spot);
  const out: number[][] = sizes.map(() => []);
  for (const { spot } of order) {
    let best = -1;
    for (let g = 0; g < groups; g += 1)
      if (out[g]!.length < sizes[g]! && (best < 0 || cost(spot, g) < cost(spot, best))) best = g;
    out[best]!.push(spot);
  }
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

  // The globe is one filled ball of radius R (`livingGlobeRadius`): places spread evenly through
  // it, then shared out to the areas as adjacent cells (the biggest nearest the middle, the
  // rest outward by cumulative mass), each area's to its clusters as cells inside it, and each
  // cluster's to its notes, nearest its centre first. Every note has the same room, so the seed is
  // already the settled ball's shape: round, filled to its core, its ramos packed lumps.
  const placed = count - orphans.length;
  const radius = livingGlobeRadius(placed, linkDistance);
  const room = radius / Math.cbrt(Math.max(placed, 1));
  const places = new Float64Array(placed * 3);
  for (let k = 0; k < placed; k += 1) {
    const r = radius * Math.cbrt((k + 0.5) / placed);
    const [x, y, z] = livingDirection(k);
    const shake = (salt: number) => (livingHash(k, -1, salt) - 0.5) * room * config.ballJitter;
    places[k * 3] = x * r + shake(1);
    places[k * 3 + 1] = y * r + shake(2);
    places[k * 3 + 2] = z * r + shake(3);
  }
  const all = Array.from({ length: placed }, (_, k) => k);
  const areaSites = ballSpiral(
    areas.map((area) => area.size),
    radius / Math.cbrt(Math.max(placed, 1)),
    0
  );
  const areaPlaces = shareOut(
    places,
    all,
    areaSites,
    areas.map((area) => area.size)
  );
  areas.forEach((area, a) => {
    const own = areaPlaces[a]!;
    const sizes = area.members.map((member) => clusters[member]!.size);
    const clusterPlaces = shareOut(places, own, spreadSites(places, own, sizes.length), sizes);
    area.members.forEach((member, c) => {
      const spots = clusterPlaces[c]!;
      const [cx, cy, cz] = centreOf(places, spots);
      spots.sort(
        (p, q) =>
          Math.hypot(places[p * 3]! - cx, places[p * 3 + 1]! - cy, places[p * 3 + 2]! - cz) -
            Math.hypot(places[q * 3]! - cx, places[q * 3 + 1]! - cy, places[q * 3 + 2]! - cz) ||
          p - q
      );
      clusters[member]!.members.forEach((note, i) => {
        const spot = spots[i]!;
        out[note * 3] = places[spot * 3]!;
        out[note * 3 + 1] = places[spot * 3 + 1]!;
        out[note * 3 + 2] = places[spot * 3 + 2]!;
        outer = Math.max(outer, Math.hypot(out[note * 3]!, out[note * 3 + 1]!, out[note * 3 + 2]!));
      });
    });
  });
  // The loose notes fill a thin layer just beyond the ball, evenly by volume.
  const inner = Math.max(outer, radius);
  const ring = inner * (1 + livingPhysicsConfig.globe.layer);
  orphans.forEach((note, i) => {
    const share = (0.5 + i * 0.618034) % 1;
    const r = Math.cbrt(inner ** 3 + share * (ring ** 3 - inner ** 3));
    const [x, y, z] = livingDirection(i);
    out[note * 3] = x * r;
    out[note * 3 + 1] = y * r;
    out[note * 3 + 2] = z * r;
  });
  return out;
}
