import {
  forceLink,
  forceSimulation,
  forceX,
  forceY,
  forceZ,
  type SimulationNodeDatum
} from "d3-force-3d";
import type { LivingDims, LivingForces, LivingLayoutInit } from "./contract";
import { livingPhysicsConfig } from "./physics-config";
import { livingHash, livingSeeds, livingShellRadius } from "./seeds";

/**
 * The living graph's simulation (F7): d3-force-3d in two or three dimensions, plus the forces a
 * library needs (clusters, the globe's shell, the elastic net's anchors) and a hand that feels
 * physical. Pure: it runs in the layout worker, on the main thread for a settled capture, and in
 * node for the feel tests. Everything is deterministic (d3's own seeded jiggle, no Math.random).
 *
 * Repulsion and collisions are first-party: d3's many-body and collide forces walk object trees
 * through closures and cost ~17 ms (2D) and ~29 ms (3D) a tick at 5,000 notes on an M-series
 * laptop, three times the budget. `createRepulsion` is the same Barnes–Hut law on one typed-array
 * tree per tick, with collisions resolved on the same walk.
 */

interface Body extends SimulationNodeDatum {
  index: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
}

interface Link {
  source: number | Body;
  target: number | Body;
  /** The relation's weight times its membership's share (same topic, same area, across areas). */
  weight: number;
  /** The drawn rest length, or NaN for `forces.linkDistance` times `spread`. */
  rest: number;
  /** This pair's own share of the link distance (a hash), so no two leaves sit at one radius. */
  spread: number;
}

/**
 * A released note on its way. One to be pinned lands: it travels on the hand's spring to its
 * landing point (where the pointer let go, carried on by the throw) and is pinned exactly there;
 * the net never drags it back. One let go freely rejoins the forces.
 */
interface Glide {
  pin: boolean;
  /** The landing's own velocity (pin only; a free note moves on its body's). */
  vx: number;
  vy: number;
  vz: number;
  /** The landing point (pin only). */
  lx: number;
  ly: number;
  lz: number;
  still: number;
  ticks: number;
}

export interface LivingPhysics {
  readonly dims: LivingDims;
  readonly count: number;
  /** One step of the simulation; true when it is at rest afterwards. */
  tick(): boolean;
  /** `count * 3` numbers (x, y, z; z is 0 in two dimensions), written into `target` when given. */
  positions(target?: Float32Array): Float32Array;
  /** The pointer took a note: from now on it follows its target on a spring. */
  grab(index: number, x: number, y: number, z: number): void;
  drag(index: number, x: number, y: number, z: number): void;
  /**
   * The pointer let go with `velocity` (units per tick, clamped). With `pin` the note lands where
   * the pointer last aimed it, carried on by the throw, and is pinned exactly there; without, it
   * rejoins the forces with that velocity.
   */
  release(index: number, velocity: { x: number; y: number; z: number }, pin: boolean): void;
  unpin(index: number | null): void;
  setForces(forces: LivingForces): void;
  reheat(): void;
  alpha(): number;
  atRest(): boolean;
  /** The pinned notes' indices, ascending. */
  pinned(): Uint32Array<ArrayBuffer>;
}

/** A relation's end as a note index (d3 swaps the indices for the bodies at initialisation). */
const endOf = (end: number | Body) => (typeof end === "number" ? end : end.index);

interface RepulsionSettings {
  /** The charge per note, times the heat (negative pushes apart). */
  strength: number;
  theta: number;
  distanceMin: number;
  distanceMax: number;
  /** The repulsion fades smoothly to nothing from this share of `distanceMax` out. */
  fadeStart: number;
  /** Two notes closer than this push apart (0: no collisions); independent of the heat, as d3's. */
  collideReach: number;
  collideStrength: number;
}

const maxDepth = 32;

function widen<T extends Int32Array | Uint8Array | Float64Array>(old: T, size: number): T {
  const fresh = new (old.constructor as new (length: number) => T)(size);
  fresh.set(old);
  return fresh;
}

/**
 * Barnes–Hut repulsion (d3's law: velocity += d · q · alpha / |d|², `distanceMin` softened,
 * nothing beyond `distanceMax`) on a quadtree (2D) or an octree (3D) of flat typed arrays, rebuilt
 * each tick. A cell farther than `distanceMax` from a note is skipped whole; a cell small and far
 * enough (width / distance < theta) acts as one mass at its centre; a leaf acts note by note, where
 * collisions are resolved too.
 */
function createRepulsion(bodies: readonly Body[], dims: LivingDims, charge: Float64Array) {
  const count = bodies.length;
  const fan = dims === 3 ? 8 : 4;
  let capacity = 0;
  let child = new Int32Array(0);
  let head = new Int32Array(0);
  let internal = new Uint8Array(0);
  let mass = new Float64Array(0);
  let comX = new Float64Array(0);
  let comY = new Float64Array(0);
  let comZ = new Float64Array(0);
  let cenX = new Float64Array(0);
  let cenY = new Float64Array(0);
  let cenZ = new Float64Array(0);
  let half = new Float64Array(0);
  const next = new Int32Array(count);
  // The notes' places copied flat once per tick: the walk reads them many times over.
  const px = new Float64Array(count);
  const py = new Float64Array(count);
  const pz = new Float64Array(count);
  const stack = new Int32Array(maxDepth * fan + fan);
  let cells = 0;

  function grow(needed: number) {
    if (needed <= capacity) return;
    capacity = Math.max(needed, capacity * 2, 64);
    child = widen(child, capacity * fan);
    head = widen(head, capacity);
    internal = widen(internal, capacity);
    mass = widen(mass, capacity);
    comX = widen(comX, capacity);
    comY = widen(comY, capacity);
    comZ = widen(comZ, capacity);
    cenX = widen(cenX, capacity);
    cenY = widen(cenY, capacity);
    cenZ = widen(cenZ, capacity);
    half = widen(half, capacity);
  }

  function cell(x: number, y: number, z: number, size: number) {
    grow(cells + 1);
    const c = cells++;
    cenX[c] = x;
    cenY[c] = y;
    cenZ[c] = z;
    half[c] = size;
    head[c] = -1;
    internal[c] = 0;
    child.fill(-1, c * fan, c * fan + fan);
    return c;
  }

  function octant(b: number, c: number) {
    return (
      (px[b]! >= cenX[c]! ? 1 : 0) |
      (py[b]! >= cenY[c]! ? 2 : 0) |
      (dims === 3 && pz[b]! >= cenZ[c]! ? 4 : 0)
    );
  }

  function childOf(c: number, o: number) {
    const h = half[c]! / 2;
    return cell(
      cenX[c]! + (o & 1 ? h : -h),
      cenY[c]! + (o & 2 ? h : -h),
      dims === 3 ? cenZ[c]! + (o & 4 ? h : -h) : 0,
      h
    );
  }

  function insert(index: number) {
    let c = 0;
    for (let depth = 0; ; depth += 1) {
      if (internal[c]) {
        const o = octant(index, c);
        let k = child[c * fan + o]!;
        if (k < 0) {
          k = childOf(c, o);
          child[c * fan + o] = k;
          head[k] = index;
          next[index] = -1;
          return;
        }
        c = k;
        continue;
      }
      const first = head[c]!;
      if (
        first < 0 ||
        depth >= maxDepth ||
        (px[first] === px[index] && py[first] === py[index] && pz[first] === pz[index])
      ) {
        next[index] = first;
        head[c] = index;
        return;
      }
      // Split: the leaf's notes (one, or several on one spot) move down together.
      const o = octant(first, c);
      const k = childOf(c, o);
      child[c * fan + o] = k;
      head[k] = first;
      head[c] = -1;
      internal[c] = 1;
    }
  }

  function build() {
    cells = 0;
    let minX = Infinity;
    let minY = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < count; i += 1) {
      const b = bodies[i]!;
      const x = (px[i] = b.x);
      const y = (py[i] = b.y);
      const z = (pz[i] = dims === 3 ? b.z : 0);
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
    const size = Math.max(maxX - minX, maxY - minY, dims === 3 ? maxZ - minZ : 0) / 2 + 1e-3;
    cell((minX + maxX) / 2, (minY + maxY) / 2, dims === 3 ? (minZ + maxZ) / 2 : 0, size * 1.0001);
    for (let i = 0; i < count; i += 1) insert(i);
    // A child is always made after its parent, so walking backwards sums children first.
    for (let c = cells - 1; c >= 0; c -= 1) {
      let m = 0;
      let x = 0;
      let y = 0;
      let z = 0;
      if (internal[c]) {
        for (let o = 0; o < fan; o += 1) {
          const k = child[c * fan + o]!;
          if (k < 0) continue;
          const km = mass[k]!;
          m += km;
          x += comX[k]! * km;
          y += comY[k]! * km;
          z += comZ[k]! * km;
        }
      } else
        for (let j = head[c]!; j >= 0; j = next[j]!) {
          const q = charge[j]!;
          m += q;
          x += px[j]! * q;
          y += py[j]! * q;
          z += pz[j]! * q;
        }
      mass[c] = m;
      comX[c] = m ? x / m : 0;
      comY[c] = m ? y / m : 0;
      comZ[c] = m ? z / m : 0;
    }
  }

  function apply(settings: RepulsionSettings) {
    if (count < 2) return;
    build();
    const { strength, collideReach, collideStrength, fadeStart } = settings;
    const theta2 = settings.theta * settings.theta;
    const min2 = settings.distanceMin * settings.distanceMin;
    const max2 = settings.distanceMax * settings.distanceMax;
    const reach2 = collideReach * collideReach;
    // The repulsion fades out over the outer part of its reach instead of stopping at its edge: a
    // hard cut, met cell by cell, would make a whole cell's mass appear at once, and the notes would
    // settle along the tree's grid (rows and rings of dots at its cells' borders).
    const fadeFrom = max2 * fadeStart * fadeStart;
    const fadeSpan = max2 - fadeFrom;
    const fade = (l: number) => {
      if (l <= fadeFrom) return 1;
      const t = 1 - (l - fadeFrom) / fadeSpan;
      return t * t * (3 - 2 * t);
    };
    for (let i = 0; i < count; i += 1) {
      const b = bodies[i]!;
      if (b.fx != null) continue;
      const x = px[i]!;
      const y = py[i]!;
      const z = pz[i]!;
      let vx = 0;
      let vy = 0;
      let vz = 0;
      let top = 0;
      stack[top++] = 0;
      while (top > 0) {
        const c = stack[--top]!;
        const h = half[c]!;
        const bx = Math.max(Math.abs(x - cenX[c]!) - h, 0);
        const by = Math.max(Math.abs(y - cenY[c]!) - h, 0);
        const bz = dims === 3 ? Math.max(Math.abs(z - cenZ[c]!) - h, 0) : 0;
        if (bx * bx + by * by + bz * bz >= max2) continue;
        if (internal[c]) {
          const dx = comX[c]! - x;
          const dy = comY[c]! - y;
          const dz = comZ[c]! - z;
          const l = dx * dx + dy * dy + dz * dz;
          const w = 2 * h;
          const near = collideReach + w;
          if ((w * w) / theta2 < l && (reach2 === 0 || l > near * near)) {
            if (l < max2) {
              const k = (strength * mass[c]! * fade(l)) / (l < min2 ? Math.sqrt(min2 * l) : l);
              vx += dx * k;
              vy += dy * k;
              vz += dz * k;
            }
            continue;
          }
          for (let o = 0; o < fan; o += 1) {
            const k = child[c * fan + o]!;
            if (k >= 0) stack[top++] = k;
          }
          continue;
        }
        for (let j = head[c]!; j >= 0; j = next[j]!) {
          if (j === i) continue;
          let dx = px[j]! - x;
          let dy = py[j]! - y;
          let dz = pz[j]! - z;
          let l = dx * dx + dy * dy + dz * dz;
          if (l === 0) {
            // Two notes on one spot: a fixed, index-derived nudge (d3 jiggles at random).
            dx = ((j - i) % 7 || 1) * 1e-6;
            dy = ((i * 3 + j) % 5) * 1e-6;
            dz = 0;
            l = dx * dx + dy * dy;
          }
          if (l < max2) {
            const k = (strength * charge[j]! * fade(l)) / (l < min2 ? Math.sqrt(min2 * l) : l);
            vx += dx * k;
            vy += dy * k;
            vz += dz * k;
          }
          if (l < reach2) {
            const d = Math.sqrt(l);
            const k = ((collideReach - d) / d) * collideStrength * 0.5;
            vx -= dx * k;
            vy -= dy * k;
            vz -= dz * k;
          }
        }
      }
      b.vx += vx;
      b.vy += vy;
      if (dims === 3) b.vz += vz;
    }
  }

  return { apply };
}

function check(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(`living physics: ${message}`);
}

function validate(init: LivingLayoutInit) {
  const { count } = init;
  const edges = init.edges.length / 2;
  check(Number.isInteger(count) && count >= 0, "count");
  check(init.seeds === null || init.seeds.length === count * 3, "seeds length");
  check(init.cluster.length === count, "cluster length");
  check(init.edges.length % 2 === 0, "edges length");
  check(init.weights.length === edges, "weights length");
  check(init.restLengths === null || init.restLengths.length === edges, "restLengths length");
  check(init.pins.length % 4 === 0, "pins length");
  for (const note of init.edges) check(note < count, "edge index");
  for (let i = 0; i < init.pins.length; i += 4) {
    const note = init.pins[i]!;
    check(Number.isInteger(note) && note >= 0 && note < count, "pin index");
  }
  for (const value of init.cluster)
    check(value >= -1 && value < init.clusterArea.length, "cluster");
  for (const value of init.clusterArea) check(value >= -1, "cluster area");
}

export function createLivingPhysics(init: LivingLayoutInit): LivingPhysics {
  validate(init);
  const config = livingPhysicsConfig;
  const { dims, count } = init;
  let forces = init.forces;
  const seeds =
    init.seeds ??
    livingSeeds({
      dims,
      count,
      cluster: init.cluster,
      clusterArea: init.clusterArea,
      linkDistance: forces.linkDistance
    });

  const bodies: Body[] = [];
  for (let i = 0; i < count; i += 1)
    bodies.push({
      index: i,
      x: seeds[i * 3]!,
      y: seeds[i * 3 + 1]!,
      z: dims === 3 ? seeds[i * 3 + 2]! : 0,
      vx: 0,
      vy: 0,
      vz: 0
    });

  const pinnedSet = new Set<number>();
  let pinnedCache: Uint32Array<ArrayBuffer> | null = null;
  const pin = (body: Body) => {
    body.fx = body.x;
    body.fy = body.y;
    if (dims === 3) body.fz = body.z;
    body.vx = body.vy = body.vz = 0;
    pinnedSet.add(body.index);
    pinnedCache = null;
  };
  const free = (body: Body) => {
    body.fx = body.fy = body.fz = null;
    if (pinnedSet.delete(body.index)) pinnedCache = null;
  };
  // Home is a note's seed, taken before the pins: the anchor's (elastic net's) rest place. A note
  // pinned at the opening still swings back to its seed once it is freed.
  const home = new Float64Array(count * 3);
  bodies.forEach((body, i) => {
    home[i * 3] = body.x;
    home[i * 3 + 1] = body.y;
    home[i * 3 + 2] = body.z;
  });
  for (let i = 0; i < init.pins.length; i += 4) {
    const body = bodies[init.pins[i]!]!;
    body.x = init.pins[i + 1]!;
    body.y = init.pins[i + 2]!;
    body.z = dims === 3 ? init.pins[i + 3]! : 0;
    pin(body);
  }

  const clusterOf = Int32Array.from(init.cluster);
  const areaOfCluster = Int32Array.from(init.clusterArea);
  const clusterCount = areaOfCluster.length;
  const areaCount = areaOfCluster.reduce((max, area) => Math.max(max, area + 1), 0);
  // Per cluster and per area: x, y, z sums, count and sum of squares (5 numbers each).
  const clusterSums = new Float64Array(clusterCount * 5);
  const areaSums = new Float64Array(areaCount * 5);
  const clusterPush = new Float64Array(clusterCount * 3);
  const areaPush = new Float64Array(areaCount * 3);
  const areaOf = (note: number) => {
    const c = clusterOf[note]!;
    return c >= 0 ? areaOfCluster[c]! : -1;
  };

  /**
   * A relation's pull by where its ends belong: full inside a topic, less inside an area, little
   * across areas, so a library's ramos stay lumps even when many relations cross them. A note with
   * no topic (a designed picture, the elastic net) keeps the full pull.
   */
  function membership(a: number, b: number) {
    const share = config.link.membership;
    if (clusterOf[a]! < 0 || clusterOf[b]! < 0 || clusterOf[a] === clusterOf[b])
      return share.sameCluster;
    const area = areaOf(a);
    return area >= 0 && area === areaOf(b) ? share.sameArea : share.otherArea;
  }

  const links: Link[] = [];
  const degree = new Uint32Array(count);
  const [spreadLow, spreadHigh] = config.link.restSpread;
  for (let e = 0; e < init.edges.length / 2; e += 1) {
    const a = init.edges[e * 2]!;
    const b = init.edges[e * 2 + 1]!;
    if (a === b) continue;
    degree[a]! += 1;
    degree[b]! += 1;
    links.push({
      source: a,
      target: b,
      weight: Math.max(0, init.weights[e]!) * membership(a, b),
      rest: init.restLengths ? init.restLengths[e]! : Number.NaN,
      spread: spreadLow + (spreadHigh - spreadLow) * livingHash(a, b, 7)
    });
  }

  // Each note's relations, flat (CSR): the hand's reach is counted in hops along them.
  const adjacencyStart = new Uint32Array(count + 1);
  for (const link of links) {
    adjacencyStart[endOf(link.source) + 1]! += 1;
    adjacencyStart[endOf(link.target) + 1]! += 1;
  }
  for (let i = 0; i < count; i += 1) adjacencyStart[i + 1]! += adjacencyStart[i]!;
  const adjacency = new Uint32Array(adjacencyStart[count]!);
  {
    const fill = adjacencyStart.slice(0, count);
    for (const link of links) {
      const a = endOf(link.source);
      const b = endOf(link.target);
      adjacency[fill[a]!++] = b;
      adjacency[fill[b]!++] = a;
    }
  }

  // Each note's charge: a hub claims more room for its satellites; a fixed per-note variety keeps
  // equal notes off one equilibrium radius. Each note's share of its cluster's pull varies the same
  // way, and a note with no relation is drawn in harder, into its topic's body instead of a ring.
  const charge = new Float64Array(count);
  const pullOf = new Float64Array(count);
  {
    const { degree: byDegree, spread } = config.charge;
    const [low, high] = config.cluster.spread;
    for (let i = 0; i < count; i += 1) {
      charge[i] =
        (1 - byDegree + byDegree * Math.sqrt(degree[i]! + 1)) *
        (1 + spread * (livingHash(i, -1, 3) - 0.5));
      pullOf[i] =
        (low + (high - low) * livingHash(i, -1, 4)) * (degree[i] === 0 ? config.cluster.lone : 1);
    }
  }

  const simulation = forceSimulation<Body>(bodies, dims)
    .stop()
    .alpha(init.start === "rest" ? 0 : config.heat.start)
    .alphaMin(0)
    .alphaDecay(config.heat.decay);

  // From a grab to the rest that follows, the groups keep the centres and spreads they had when
  // the hand came: a note pulled across the picture must not drag its whole topic and area after it
  // (nor swell its area's body against the others). Only its relations carry the pull.
  let groupsHeld = false;
  let groupsSummed = false;

  /** Each cluster's and area's sums (centre, size, spread) of this tick, 5 numbers each. */
  function sumGroups() {
    if (groupsHeld && groupsSummed) return;
    groupsSummed = true;
    clusterSums.fill(0);
    areaSums.fill(0);
    for (const body of bodies) {
      const c = clusterOf[body.index]!;
      if (c < 0) continue;
      const square = body.x * body.x + body.y * body.y + body.z * body.z;
      clusterSums[c * 5]! += body.x;
      clusterSums[c * 5 + 1]! += body.y;
      clusterSums[c * 5 + 2]! += body.z;
      clusterSums[c * 5 + 3]! += 1;
      clusterSums[c * 5 + 4]! += square;
      const a = areaOfCluster[c]!;
      if (a < 0) continue;
      areaSums[a * 5]! += body.x;
      areaSums[a * 5 + 1]! += body.y;
      areaSums[a * 5 + 2]! += body.z;
      areaSums[a * 5 + 3]! += 1;
      areaSums[a * 5 + 4]! += square;
    }
  }

  function clusterForce(alpha: number) {
    const pull = forces.cluster * config.cluster.scale * alpha;
    const areaPull = pull * config.cluster.areaShare;
    // Within `reach` link distances the pull grows as distance^falloff, not linearly: a linear trap
    // against the notes' repulsion packs a topic into an even disc whose rim is a ring of dots; a
    // softer law leaves a lump dense in the middle and thinning out, as a real topic looks. Beyond
    // it the pull is linear again, so no small topic drifts away from its area.
    const reference = forces.linkDistance * config.cluster.reach;
    const exponent = config.cluster.falloff - 1;
    const toward = (body: Body, sums: Float64Array, at: number, k: number) => {
      const n = sums[at + 3]!;
      const dx = sums[at]! / n - body.x;
      const dy = sums[at + 1]! / n - body.y;
      const dz = sums[at + 2]! / n - body.z;
      const d = Math.hypot(dx, dy, dz);
      if (d < 1e-9) return;
      const scale = d < reference ? k * Math.pow(Math.max(d, 1) / reference, exponent) : k;
      body.vx += dx * scale;
      body.vy += dy * scale;
      body.vz += dz * scale;
    };
    for (const body of bodies) {
      const c = clusterOf[body.index]!;
      if (c < 0) continue;
      const own = pullOf[body.index]!;
      toward(body, clusterSums, c * 5, pull * own);
      const a = areaOfCluster[c]!;
      if (a >= 0) toward(body, areaSums, a * 5, areaPull * own);
    }
  }

  /**
   * Groups as bodies: each is a disc (2D) or a ball (3D) as wide as `spreadShare` × its notes' RMS
   * spread (+ half a link), and two that overlap, with `reach` of room, are pushed apart whole (the
   * lighter further) at `strength` × the heat per unit of overlap. `pairs` says which two may meet.
   */
  function pushApart(
    sums: Float64Array,
    push: Float64Array,
    groups: number,
    settings: { strength: number; reach: number; spreadShare: number },
    alpha: number,
    pairs: (a: number, b: number) => boolean
  ) {
    push.fill(0);
    const radius = (a: number) => {
      const n = sums[a * 5 + 3]!;
      const cx = sums[a * 5]! / n;
      const cy = sums[a * 5 + 1]! / n;
      const cz = sums[a * 5 + 2]! / n;
      const spread = sums[a * 5 + 4]! / n - cx * cx - cy * cy - cz * cz;
      return Math.sqrt(Math.max(spread, 0)) * settings.spreadShare + forces.linkDistance * 0.5;
    };
    for (let a = 0; a < groups; a += 1) {
      const na = sums[a * 5 + 3]!;
      if (!na) continue;
      const ra = radius(a);
      for (let b = a + 1; b < groups; b += 1) {
        const nb = sums[b * 5 + 3]!;
        if (!nb || !pairs(a, b)) continue;
        let dx = sums[b * 5]! / nb - sums[a * 5]! / na;
        let dy = sums[b * 5 + 1]! / nb - sums[a * 5 + 1]! / na;
        let dz = dims === 3 ? sums[b * 5 + 2]! / nb - sums[a * 5 + 2]! / na : 0;
        let d = Math.hypot(dx, dy, dz);
        const want = (ra + radius(b)) * settings.reach;
        if (d >= want) continue;
        if (d < 1e-6) {
          // Two groups on one spot: a fixed, index-derived direction.
          dx = Math.cos(a * 2.4 + b);
          dy = Math.sin(a * 2.4 + b);
          dz = 0;
          d = 1;
        }
        const k = ((want - d) / d) * settings.strength * alpha;
        const shareA = nb / (na + nb);
        push[a * 3]! -= dx * k * shareA;
        push[a * 3 + 1]! -= dy * k * shareA;
        push[a * 3 + 2]! -= dz * k * shareA;
        push[b * 3]! += dx * k * (1 - shareA);
        push[b * 3 + 1]! += dy * k * (1 - shareA);
        push[b * 3 + 2]! += dz * k * (1 - shareA);
      }
    }
  }

  /**
   * The areas as bodies (the ramos), and inside each area its topics, more gently: their glows never
   * stack, relations across cannot draw them into one blob, and an area is a lump of lumps (its
   * topics) instead of an even disc.
   */
  function bodyForce(alpha: number) {
    if (clusterCount === 0) return;
    pushApart(areaSums, areaPush, areaCount, config.areas, alpha, () => true);
    pushApart(
      clusterSums,
      clusterPush,
      clusterCount,
      config.topics,
      alpha,
      (a, b) => areaOfCluster[a]! >= 0 && areaOfCluster[a] === areaOfCluster[b]
    );
    for (const body of bodies) {
      const c = clusterOf[body.index]!;
      if (c < 0) continue;
      const a = areaOfCluster[c]!;
      body.vx += clusterPush[c * 3]! + (a >= 0 ? areaPush[a * 3]! : 0);
      body.vy += clusterPush[c * 3 + 1]! + (a >= 0 ? areaPush[a * 3 + 1]! : 0);
      if (dims === 3) body.vz += clusterPush[c * 3 + 2]! + (a >= 0 ? areaPush[a * 3 + 2]! : 0);
    }
  }

  function shellForce(alpha: number) {
    const radius = livingShellRadius(count, forces.linkDistance);
    const pull = forces.shell * config.shellScale * alpha;
    for (const body of bodies) {
      const r = Math.hypot(body.x, body.y, body.z);
      if (r < 1e-6) continue;
      const k = ((radius - r) / r) * pull;
      body.vx += body.x * k;
      body.vy += body.y * k;
      body.vz += body.z * k;
    }
  }

  // The elastic net is a spring to home that does not cool: a pulled note always comes back. While
  // a note is in the hand (or landing) the anchors of the notes within `elastic.heldReach`
  // relations of it soften to `elastic.heldAnchorShare` and the others firm up to
  // `elastic.restAnchorShare`, so its neighbourhood comes along and the rest of the picture stays;
  // from the landing they ease back to their strength (smoothstep) and the neighbourhood swings to
  // its lean.
  let anchorEase = 1;
  const easeCurve = () => anchorEase * anchorEase * (3 - 2 * anchorEase);
  const softened = new Uint8Array(count);
  function soften(from: number) {
    let frontier = [from];
    softened[from] = 1;
    for (let hop = 0; hop < config.elastic.heldReach && frontier.length; hop += 1) {
      const next: number[] = [];
      for (const note of frontier)
        for (let k = adjacencyStart[note]!; k < adjacencyStart[note + 1]!; k += 1) {
          const other = adjacency[k]!;
          if (softened[other]) continue;
          softened[other] = 1;
          next.push(other);
        }
      frontier = next;
    }
  }
  function anchorForce() {
    const pull = forces.anchor * config.anchorScale;
    const soft = config.elastic.heldAnchorShare;
    const t = easeCurve();
    const softPull = pull * (soft + (1 - soft) * t);
    const firmPull = pull * (config.elastic.restAnchorShare * (1 - t) + t);
    for (const body of bodies) {
      const i = body.index * 3;
      const k = anchorEase < 1 ? (softened[body.index] ? softPull : firmPull) : pull;
      body.vx += (home[i]! - body.x) * k;
      body.vy += (home[i + 1]! - body.y) * k;
      if (dims === 3) body.vz += (home[i + 2]! - body.z) * k;
    }
  }

  const repulsion = createRepulsion(bodies, dims, charge);
  const collides = () => forces.collide > 0 && count <= config.collide.maxCount;
  function repelForce(alpha: number) {
    repulsion.apply({
      strength: -forces.repulsion * alpha,
      theta: config.manyBody.theta,
      distanceMin: config.manyBody.distanceMin,
      distanceMax: forces.linkDistance * config.manyBody.distanceMaxLinks,
      fadeStart: config.manyBody.fadeStart,
      collideReach: collides() ? forces.collide * 2 : 0,
      collideStrength: config.collide.strength
    });
  }

  /**
   * The elastic net (`forces.anchor > 0`): the relations and the anchors are true springs at
   * constant strength (the heat scales neither) and rest is decided by speed, so a released net
   * swings once or twice and stops instead of creeping home as the heat cools.
   */
  const elasticNet = () => forces.anchor > 0;

  // A relation's stiffness (d3's link strength, clamped) and its rest length, under the forces.
  const strengthOf = (link: Link) => {
    const a = degree[endOf(link.source)]!;
    const b = degree[endOf(link.target)]!;
    return Math.min(
      config.link.maxStrength,
      (forces.linkStrength * link.weight) / Math.sqrt(Math.max(1, Math.min(a, b)))
    );
  };
  const restOf = (link: Link) =>
    Number.isNaN(link.rest) ? forces.linkDistance * link.spread : link.rest;

  /**
   * The relations as plain springs on the notes' places now (d3's law without its look-ahead), at
   * `alpha` times their strength; with `only`, just the relations both of whose ends it accepts.
   */
  function handSprings(alpha: number, only?: (a: number, b: number) => boolean) {
    if (!(forces.linkStrength > 0)) return;
    for (const link of links) {
      const a = endOf(link.source);
      const b = endOf(link.target);
      if (only && !only(a, b)) continue;
      const source = bodies[a]!;
      const target = bodies[b]!;
      let dx = target.x - source.x;
      let dy = target.y - source.y;
      let dz = dims === 3 ? target.z - source.z : 0;
      let l = Math.hypot(dx, dy, dz);
      if (l < 1e-9) {
        dx = 1e-6;
        dy = dz = 0;
        l = 1e-6;
      }
      const k = ((l - restOf(link)) / l) * alpha * strengthOf(link);
      const bias = degree[a]! / (degree[a]! + degree[b]!);
      target.vx -= dx * k * bias;
      target.vy -= dy * k * bias;
      target.vz -= dz * k * bias;
      source.vx += dx * k * (1 - bias);
      source.vy += dy * k * (1 - bias);
      source.vz += dz * k * (1 - bias);
    }
  }

  function configure(next: LivingForces) {
    forces = next;
    simulation.velocityDecay(forces.damping);
    simulation.force("charge", forces.repulsion > 0 || collides() ? repelForce : null);
    const link =
      links.length && forces.linkStrength > 0
        ? forceLink<Body, Link>(links).distance(restOf).strength(strengthOf)
        : null;
    // In the elastic net the relations ignore the heat: d3's link force is called at full heat.
    // Elsewhere, while the hand is at work, they are true springs (`handSprings`): d3's relations
    // aim at where the notes will be next tick, which damps a pulled note's neighbours to a stop the
    // moment it stops; the hand's neighbours must keep their momentum and swing.
    simulation.force(
      "link",
      link
        ? Object.assign(
            (alpha: number) => {
              if (elasticNet()) {
                link(1);
                // The softened neighbourhood's own relations firm up while the hand holds it.
                const extra = (config.elastic.heldLinkBoost - 1) * (1 - easeCurve());
                if (extra > 0) handSprings(extra, (a, b) => softened[a] === 1 && softened[b] === 1);
              } else if (groupsHeld) handSprings(alpha * config.hand.linkBoost);
              else link(alpha);
            },
            {
              initialize: (nodes: Body[], random?: () => number, numDimensions?: number) =>
                link.initialize?.(nodes, random, numDimensions)
            }
          )
        : null
    );
    const gravity = forces.gravity > 0;
    simulation.force("x", gravity ? forceX<Body>(0).strength(forces.gravity) : null);
    simulation.force("y", gravity ? forceY<Body>(0).strength(forces.gravity) : null);
    simulation.force("z", gravity && dims === 3 ? forceZ<Body>(0).strength(forces.gravity) : null);
    // The groups' sums first: the cluster pull and the bodies read them.
    const grouped = clusterCount > 0;
    simulation.force("groups", grouped ? sumGroups : null);
    simulation.force("cluster", forces.cluster > 0 && grouped ? clusterForce : null);
    simulation.force("bodies", grouped && !elasticNet() ? bodyForce : null);
    simulation.force("shell", forces.shell > 0 && dims === 3 ? shellForce : null);
    simulation.force("anchor", forces.anchor > 0 ? anchorForce : null);
  }
  configure(forces);

  let held: {
    body: Body;
    tx: number;
    ty: number;
    tz: number;
    vx: number;
    vy: number;
    vz: number;
  } | null = null;
  const gliding = new Map<Body, Glide>();
  let cold = 0;
  // Ticks the hand's heat outlives a release, so the neighbours swing at full strength.
  let afterglow = 0;
  // The elastic net's rest: ticks in a row no note moved faster than `release.restSpeed`. A net
  // opened at rest is still from its first frame.
  let still = init.start === "rest" ? config.release.restTicks : 0;

  // A drag's cooling is quicker than an opening's (`heat.releaseDecay`): the swing is in the first
  // second, and the rest must follow within the feel's budget.
  const warm = (heat: number, decay: number = config.heat.decay) => {
    simulation.alpha(Math.max(simulation.alpha(), heat));
    simulation.alphaDecay(decay);
    cold = 0;
    still = 0;
  };
  /**
   * The hand's heat is local (free simulation only): from a grab to the rest after it, only the
   * notes within `hand.reach` relations of a note in the hand, or `hand.room` link distances of
   * where it travels, move; the others are held still where they stood. A picture that came to
   * rest is not yet at equilibrium everywhere (the heat ran out first), and warming all of it again
   * would let far clusters creep while one note is dragged.
   */
  const stilled = new Uint8Array(count);
  const reached = new Uint8Array(count);
  let stilledAny = false;
  function holdStill(body: Body) {
    if (reached[body.index] || body.fx != null) return;
    stilled[body.index] = 1;
    body.fx = body.x;
    body.fy = body.y;
    if (dims === 3) body.fz = body.z;
    body.vx = body.vy = body.vz = 0;
    stilledAny = true;
  }
  function wake(index: number) {
    reached[index] = 1;
    if (!stilled[index]) return;
    stilled[index] = 0;
    const body = bodies[index]!;
    body.fx = body.fy = body.fz = null;
  }
  function reach(from: number) {
    let frontier = [from];
    wake(from);
    for (let hop = 0; hop < config.hand.reach && frontier.length; hop += 1) {
      const next: number[] = [];
      for (const note of frontier)
        for (let k = adjacencyStart[note]!; k < adjacencyStart[note + 1]!; k += 1) {
          const other = adjacency[k]!;
          if (reached[other]) continue;
          wake(other);
          next.push(other);
        }
      frontier = next;
    }
    for (const body of bodies) holdStill(body);
  }
  // The notes near where a note in the hand travels make room for it.
  function makeRoom(at: Body) {
    if (!stilledAny) return;
    const room = config.hand.room * forces.linkDistance;
    const room2 = room * room;
    for (let i = 0; i < count; i += 1) {
      if (!stilled[i]) continue;
      const body = bodies[i]!;
      const dx = body.x - at.x;
      const dy = body.y - at.y;
      const dz = body.z - at.z;
      if (dx * dx + dy * dy + dz * dz < room2) wake(i);
    }
  }
  function unstillAll() {
    if (stilledAny) for (let i = 0; i < count; i += 1) if (stilled[i]) wake(i);
    stilledAny = false;
    reached.fill(0);
  }

  // The hand begins (a grab) or the picture is reorganised (a slider, "Reorganizar", an unpin).
  const handAt = (working: boolean) => {
    groupsHeld = working;
    simulation.velocityDecay(working && !elasticNet() ? config.hand.damping : forces.damping);
    if (!working) unstillAll();
  };
  const landing = () => {
    for (const glide of gliding.values()) if (glide.pin) return true;
    return false;
  };
  // The hand let go of the last note: the held heat outlives it by the afterglow, then cools.
  const afterHand = () => {
    if (held || landing()) return;
    afterglow = config.heat.afterglow;
    warm(config.heat.held, config.heat.releaseDecay);
    if (groupsHeld && !elasticNet()) simulation.velocityDecay(config.hand.swingDamping);
  };

  // The hand: the held note follows its target on its own spring, then is set there for the
  // forces of this tick (its neighbours feel it; it does not feel them).
  function stepHand() {
    if (!held) return;
    const { body } = held;
    const { stiffness, retain } = config.grab;
    held.vx = (held.vx + (held.tx - body.x) * stiffness) * retain;
    held.vy = (held.vy + (held.ty - body.y) * stiffness) * retain;
    held.vz = dims === 3 ? (held.vz + (held.tz - body.z) * stiffness) * retain : 0;
    body.fx = body.x = body.x + held.vx;
    body.fy = body.y = body.y + held.vy;
    if (dims === 3) body.fz = body.z = body.z + held.vz;
    makeRoom(body);
  }

  // A landing note rides a spring like the hand's (a little more damped: a fast drop overshoots its
  // point by about a tenth) before the forces of the tick, so its neighbours feel where it is.
  function stepLandings() {
    const { stiffness, retain } = config.release.landing;
    for (const [body, glide] of gliding) {
      if (!glide.pin) continue;
      glide.vx = (glide.vx + (glide.lx - body.x) * stiffness) * retain;
      glide.vy = (glide.vy + (glide.ly - body.y) * stiffness) * retain;
      glide.vz = dims === 3 ? (glide.vz + (glide.lz - body.z) * stiffness) * retain : 0;
      body.fx = body.x = body.x + glide.vx;
      body.fy = body.y = body.y + glide.vy;
      if (dims === 3) body.fz = body.z = body.z + glide.vz;
      makeRoom(body);
    }
  }

  function stepGlides() {
    const { restSpeed, restTicks, maxTicks, landNear, landTicks } = config.release;
    let landed = false;
    for (const [body, glide] of gliding) {
      glide.ticks += 1;
      if (glide.pin) {
        // Near and slow (or out of time): set exactly on the landing point and pinned there.
        const off = Math.hypot(glide.lx - body.x, glide.ly - body.y, glide.lz - body.z);
        const speed = Math.hypot(glide.vx, glide.vy, glide.vz);
        if ((off > landNear || speed > landNear) && glide.ticks < landTicks) continue;
        gliding.delete(body);
        body.x = glide.lx;
        body.y = glide.ly;
        if (dims === 3) body.z = glide.lz;
        pin(body);
        landed = true;
        continue;
      }
      const speed = Math.hypot(body.vx, body.vy, body.vz);
      glide.still = speed < restSpeed ? glide.still + 1 : 0;
      if (glide.still < restTicks && glide.ticks < maxTicks) continue;
      gliding.delete(body);
    }
    if (landed) afterHand();
  }

  function stepAnchorEase() {
    if (!elasticNet()) return;
    const { easeInTicks, easeOutTicks } = config.elastic;
    anchorEase =
      held || landing()
        ? Math.max(0, anchorEase - 1 / easeInTicks)
        : Math.min(1, anchorEase + 1 / easeOutTicks);
    if (anchorEase === 1) softened.fill(0);
  }

  function maxSpeed() {
    let max = 0;
    for (const body of bodies) max = Math.max(max, Math.hypot(body.vx, body.vy, body.vz));
    return max;
  }

  function atRest() {
    if (held || gliding.size) return false;
    if (elasticNet()) return still >= config.release.restTicks && anchorEase === 1;
    if (simulation.alpha() >= config.heat.floor) return false;
    return cold >= config.coldTicks || maxSpeed() < config.release.restSpeed;
  }

  const bodyAt = (index: number) => {
    check(Number.isInteger(index) && index >= 0 && index < count, "note index");
    return bodies[index]!;
  };

  function grab(index: number, x: number, y: number, z: number) {
    const body = bodyAt(index);
    const previous = held;
    if (previous && previous.body !== body) free(previous.body);
    const same = previous?.body === body;
    // A landing note hands its momentum to the hand; a free one its velocity.
    const glide = gliding.get(body);
    gliding.delete(body);
    free(body);
    const from = same ? previous : glide?.pin ? glide : body;
    held = {
      body,
      tx: x,
      ty: y,
      tz: dims === 3 ? z : 0,
      vx: from.vx,
      vy: from.vy,
      vz: dims === 3 ? from.vz : 0
    };
    afterglow = 0;
    if (!groupsHeld) handAt(true);
    if (!elasticNet()) reach(index);
    else soften(index);
    simulation.alphaTarget(config.heat.held);
    warm(config.heat.held);
  }

  // Freed while landing, a note rejoins the forces with its momentum instead of being pinned.
  function letGo(body: Body) {
    free(body);
    const glide = gliding.get(body);
    if (!glide?.pin) return;
    glide.pin = false;
    body.vx = glide.vx;
    body.vy = glide.vy;
    body.vz = glide.vz;
    afterHand();
  }

  return {
    dims,
    count,
    tick() {
      if (count === 0) return true;
      stepAnchorEase();
      stepHand();
      stepLandings();
      simulation.tick();
      stepGlides();
      if (afterglow > 0 && --afterglow === 0 && !held) {
        simulation.alphaTarget(0);
        // The swing is done: what motion is left dies out quickly instead of ringing.
        if (groupsHeld && !elasticNet()) simulation.velocityDecay(config.hand.settleDamping);
      }
      if (simulation.alpha() < config.heat.floor) cold += 1;
      if (elasticNet()) still = maxSpeed() < config.release.restSpeed ? still + 1 : 0;
      const rest = atRest();
      if (rest && groupsHeld) handAt(false);
      return rest;
    },
    positions(target) {
      const out = target ?? new Float32Array(count * 3);
      check(out.length === count * 3, "positions target length");
      for (let i = 0; i < count; i += 1) {
        const body = bodies[i]!;
        out[i * 3] = body.x;
        out[i * 3 + 1] = body.y;
        out[i * 3 + 2] = dims === 3 ? body.z : 0;
      }
      return out;
    },
    grab,
    drag(index, x, y, z) {
      if (held?.body.index !== index) return grab(index, x, y, z);
      held.tx = x;
      held.ty = y;
      held.tz = dims === 3 ? z : 0;
      cold = 0;
    },
    release(index, velocity, pinIt) {
      const body = bodyAt(index);
      const hand = held?.body === body ? held : null;
      if (hand) held = null;
      const before = gliding.get(body);
      free(body);
      let vx = velocity.x;
      let vy = velocity.y;
      let vz = dims === 3 ? velocity.z : 0;
      const speed = Math.hypot(vx, vy, vz);
      const limit = config.release.throwMax;
      if (speed > limit) {
        vx *= limit / speed;
        vy *= limit / speed;
        vz *= limit / speed;
      }
      if (pinIt) {
        // The landing point: the pointer's last target (or, out of the hand, where the note is
        // headed), carried on by the throw.
        const glide = config.release.glide;
        const [fromX, fromY, fromZ] = hand
          ? [hand.tx, hand.ty, hand.tz]
          : before?.pin
            ? [before.lx, before.ly, before.lz]
            : [body.x, body.y, body.z];
        const moving = hand ?? (before?.pin ? before : null);
        gliding.set(body, {
          pin: true,
          vx: moving?.vx ?? 0,
          vy: moving?.vy ?? 0,
          vz: dims === 3 ? (moving?.vz ?? 0) : 0,
          lx: fromX + vx * glide,
          ly: fromY + vy * glide,
          lz: dims === 3 ? fromZ + vz * glide : 0,
          still: 0,
          ticks: 0
        });
        afterglow = 0;
        simulation.alphaTarget(config.heat.held);
        warm(config.heat.held);
      } else {
        body.vx = vx;
        body.vy = vy;
        body.vz = vz;
        gliding.set(body, {
          pin: false,
          vx: 0,
          vy: 0,
          vz: 0,
          lx: 0,
          ly: 0,
          lz: 0,
          still: 0,
          ticks: 0
        });
        afterHand();
      }
    },
    unpin(index) {
      if (index !== null) letGo(bodyAt(index));
      else {
        for (const note of [...pinnedSet]) free(bodies[note]!);
        for (const body of [...gliding.keys()]) letGo(body);
      }
      handAt(false);
      warm(config.heat.unpin);
    },
    setForces(next) {
      configure(next);
      handAt(false);
      warm(config.heat.forces);
    },
    reheat() {
      handAt(false);
      warm(config.heat.reheat);
    },
    alpha: () => simulation.alpha(),
    atRest,
    pinned() {
      pinnedCache ??= Uint32Array.from([...pinnedSet].sort((a, b) => a - b));
      return pinnedCache;
    }
  };
}
