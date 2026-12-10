import {
  forceLink,
  forceSimulation,
  forceX,
  forceY,
  forceZ,
  type SimulationNodeDatum
} from "d3-force-3d";
import type { LivingDims, LivingForces, LivingLayoutInit } from "./contract";
import { livingForceDefaults, livingPhysicsConfig } from "./physics-config";
import {
  livingDirection,
  livingGlobeRadius,
  livingHash,
  livingSeeds,
  livingShellRadius
} from "./seeds";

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

/** The k-th of `count` points evenly round the unit circle, turned by `turn` (z 0). */
function circlePoint(k: number, count: number, turn: number): [number, number, number] {
  const angle = turn + (2 * Math.PI * k) / Math.max(count, 1);
  return [Math.cos(angle), Math.sin(angle), 0];
}

/** The k-th of `count` points spread evenly over the unit sphere (a Fibonacci lattice). */
function spherePoint(k: number, count: number): [number, number, number] {
  const h = 1 - (2 * k + 1) / Math.max(count, 1);
  const ring = Math.sqrt(Math.max(0, 1 - h * h));
  const angle = k * Math.PI * (3 - Math.sqrt(5));
  return [Math.cos(angle) * ring, h, Math.sin(angle) * ring];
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
    // A note without a place in a library with places leans on its relations, never drags a ramo.
    if (clusterCount > 0 && (clusterOf[a]! < 0 || clusterOf[b]! < 0)) return config.loose.linkShare;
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
    // The globe's ball holds its notes (`holdGroups`), except while the hand works: then its ball
    // forces rest and the topics pull as on the flat picture, so the neighbourhood swings alike.
    if (dims === 3 && !elasticNet() && !groupsHeld) return holdGroups(pull, areaPull);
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
   * The globe's topics and ramos hold their notes without packing them (`config.globe.hold`): a
   * group's notes are pulled toward its centre only beyond the radius its share of the ball would
   * have (`livingGlobeRadius` of its notes, × `reach`), and inside it at a `core` share of that
   * pull, so a topic is a soft lump inside its ramo and the ramos fill the ball up to their seams.
   */
  function holdGroups(pull: number, areaPull: number) {
    const { reach, core } = config.globe.hold;
    const toward = (body: Body, sums: Float64Array, at: number, k: number) => {
      const n = sums[at + 3]!;
      const dx = sums[at]! / n - body.x;
      const dy = sums[at + 1]! / n - body.y;
      const dz = sums[at + 2]! / n - body.z;
      const d = Math.hypot(dx, dy, dz);
      if (d < 1e-9) return;
      const room = livingGlobeRadius(n, forces.linkDistance) * reach;
      const scale = (k * (core * d + Math.max(0, d - room))) / d;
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

  // The globe's notes with a place (all of them when the library has no clusters): they fill the
  // ball; the others keep their slots outside it (`looseForce`).
  const placed = clusterCount > 0 ? clusterOf.reduce((sum, c) => sum + (c >= 0 ? 1 : 0), 0) : count;
  const placedOf = (index: number) => clusterCount === 0 || clusterOf[index]! >= 0;

  /**
   * The globe's ball (`config.globe`, `ballForce`). The notes with a place fill it evenly: each is
   * drawn along its radius toward where its rank among the notes' distances from the middle would
   * sit in a uniformly filled ball of radius R (R × the share of notes nearer the middle,
   * cube-rooted), so the ball is filled to its core and as dense at its rim as inside, while every
   * note keeps its order outward (a ramo seeded in the middle stays there).
   */
  const fillBins = 64;
  const fillCount = new Float64Array(fillBins);
  const fillBelow = new Float64Array(fillBins + 1);
  let fillReach = 0;
  function sumFill() {
    fillCount.fill(0);
    fillReach = 0;
    for (const body of bodies)
      if (placedOf(body.index)) fillReach = Math.max(fillReach, Math.hypot(body.x, body.y, body.z));
    fillReach = fillReach * (1 + 1e-6) + 1e-9;
    for (const body of bodies)
      if (placedOf(body.index)) {
        const r = Math.hypot(body.x, body.y, body.z);
        fillCount[Math.min(fillBins - 1, Math.floor((r / fillReach) * fillBins))]! += 1;
      }
    for (let k = 0; k < fillBins; k += 1) fillBelow[k + 1] = fillBelow[k]! + fillCount[k]!;
  }
  /**
   * The ramos as cells of one ball: a note nearer another ramo's centre than its own (or within
   * `margin` of the plane halfway between them) is pushed back across that plane, so neighbouring
   * ramos meet along a thin seam instead of mixing or leaving a gap.
   */
  const areaCentre = new Float64Array(areaCount * 3);
  /** Each ramo's room: the square of the radius its notes' share of the ball would have. */
  const areaRoom = new Float64Array(areaCount);
  function cellForce(body: Body, a: number, pull: number, margin: number) {
    const ax = areaCentre[a * 3]!;
    const ay = areaCentre[a * 3 + 1]!;
    const az = areaCentre[a * 3 + 2]!;
    const own = (body.x - ax) ** 2 + (body.y - ay) ** 2 + (body.z - az) ** 2 - areaRoom[a]!;
    for (let b = 0; b < areaCount; b += 1) {
      if (b === a || !areaSums[b * 5 + 3]) continue;
      const bx = areaCentre[b * 3]!;
      const by = areaCentre[b * 3 + 1]!;
      const bz = areaCentre[b * 3 + 2]!;
      const apart = Math.hypot(ax - bx, ay - by, az - bz);
      if (apart < 1e-6) continue;
      const other = (body.x - bx) ** 2 + (body.y - by) ** 2 + (body.z - bz) ** 2 - areaRoom[b]!;
      // How far past the halfway plane toward b the note stands (negative: on its own side).
      const past = (own - other) / (2 * apart) + margin;
      if (past <= 0) continue;
      // Eased in over `margin` (quadratic, then linear): a hard onset would press the notes at a
      // seam into one flat sheet, seen edge-on as a line of dots.
      const push = past < 2 * margin ? (past * past) / (4 * margin) : past - margin;
      const k = (pull * push) / apart;
      body.vx += (ax - bx) * k;
      body.vy += (ay - by) * k;
      body.vz += (az - bz) * k;
    }
  }

  /**
   * The same along a few directions a tick (turning through the sphere from tick to tick): each
   * note with a place is drawn along the direction toward where its rank would sit in a uniformly
   * filled ball's profile seen from that side, so the ball is as wide from every side (a small
   * library's handful of notes on the rim included).
   */
  const sliceBins = 256;
  const sliceCount = new Float64Array(sliceBins);
  const sliceBelow = new Float64Array(sliceBins + 1);
  // A uniform ball's profile, inverted: the place (in radii, -1 to 1) below which a share k / 1024
  // of its volume lies, from (2 + 3u - u³) / 4.
  const profile = new Float64Array(1025);
  for (let k = 0; k <= 1024; k += 1) {
    let low = -1;
    let high = 1;
    for (let step = 0; step < 40; step += 1) {
      const u = (low + high) / 2;
      if ((2 + 3 * u - u * u * u) / 4 < k / 1024) low = u;
      else high = u;
    }
    profile[k] = (low + high) / 2;
  }
  let sliceTurn = 0;
  function sliceFill(radius: number, k: number) {
    const { slices, sliceNotes } = config.globe;
    const many = Math.max(slices, Math.ceil(sliceNotes / Math.max(placed, 1)));
    // A displacement seen along evenly spread directions sums to a third of it per direction.
    k *= 3 / many;
    for (let s = 0; s < many; s += 1) {
      const [ux, uy, uz] = livingDirection(sliceTurn++);
      let low = Infinity;
      let high = -Infinity;
      for (const body of bodies) {
        if (!placedOf(body.index)) continue;
        const t = body.x * ux + body.y * uy + body.z * uz;
        if (t < low) low = t;
        if (t > high) high = t;
      }
      const span = (high - low) * (1 + 1e-6) + 1e-9;
      sliceCount.fill(0);
      for (const body of bodies) {
        if (!placedOf(body.index)) continue;
        const t = body.x * ux + body.y * uy + body.z * uz;
        sliceCount[Math.min(sliceBins - 1, Math.floor(((t - low) / span) * sliceBins))]! += 1;
      }
      for (let b = 0; b < sliceBins; b += 1) sliceBelow[b + 1] = sliceBelow[b]! + sliceCount[b]!;
      const total = Math.max(sliceBelow[sliceBins]!, 1);
      for (const body of bodies) {
        if (!placedOf(body.index)) continue;
        const t = body.x * ux + body.y * uy + body.z * uz;
        const at = Math.min(sliceBins, ((t - low) / span) * sliceBins);
        const bin = Math.min(sliceBins - 1, Math.floor(at));
        const share = ((sliceBelow[bin]! + (at - bin) * sliceCount[bin]!) / total) * 1024;
        const j = Math.min(1023, Math.floor(share));
        const u = profile[j]! + (share - j) * (profile[j + 1]! - profile[j]!);
        const f = (u * radius - t) * k;
        body.vx += ux * f;
        body.vy += uy * f;
        body.vz += uz * f;
      }
    }
  }

  /**
   * The globe's free simulation in place of the flat picture's pull to the middle: the ball filled
   * evenly (by radius and from every side), its ramos packed as cells and pulled whole toward the
   * middle (the bigger ones harder); the notes without a place are `looseForce`'s.
   */
  function ballForce(alpha: number) {
    // While the hand works the ball holds its shape as it stood (the notes away from the hand are
    // still): its neighbourhood answers the relations alone, and swings as on the flat picture.
    if (groupsHeld) return;
    const { fill, areaGravity, sizeWeight } = config.globe;
    const radius = livingGlobeRadius(placed, forces.linkDistance);
    // The shaping pulls answer within the same few ticks at any damping: a velocity kept longer
    // than the globe's default keeps (a lower damping slider) carries them further, so they are
    // gentler by as much (else, summed, they ring up instead of settling).
    const glide = (damping: number) => damping / (1 - damping);
    const tame = Math.min(1, glide(forces.damping) / glide(livingForceDefaults.globe.damping));
    if (config.globe.slice > 0) sliceFill(radius, config.globe.slice * alpha * tame);
    sumFill();
    const k = fill * alpha * tame;
    const pull = forces.gravity * areaGravity * alpha;
    const meanArea = areaCount > 0 ? placed / areaCount : 1;
    for (let a = 0; a < areaCount; a += 1) {
      const n = areaSums[a * 5 + 3]!;
      const share = n > 0 ? (pull * Math.pow(n / meanArea, sizeWeight)) / n : 0;
      areaPush[a * 3] = -areaSums[a * 5]! * share;
      areaPush[a * 3 + 1] = -areaSums[a * 5 + 1]! * share;
      areaPush[a * 3 + 2] = -areaSums[a * 5 + 2]! * share;
    }
    const total = fillBelow[fillBins]!;
    const cellPull = config.globe.cells.strength * alpha * tame;
    const margin = config.globe.cells.margin * forces.linkDistance;
    for (let a = 0; a < areaCount; a += 1) {
      const n = areaSums[a * 5 + 3]!;
      areaCentre[a * 3] = n > 0 ? areaSums[a * 5]! / n : 0;
      areaCentre[a * 3 + 1] = n > 0 ? areaSums[a * 5 + 1]! / n : 0;
      areaCentre[a * 3 + 2] = n > 0 ? areaSums[a * 5 + 2]! / n : 0;
      areaRoom[a] = livingGlobeRadius(n, forces.linkDistance) ** 2 * config.globe.cells.power;
    }
    for (const body of bodies) {
      // The notes without a place keep their slots outside the ball (`looseForce`).
      if (!placedOf(body.index)) continue;
      const r = Math.hypot(body.x, body.y, body.z);
      const c = clusterOf[body.index]!;
      const a = c >= 0 ? areaOfCluster[c]! : -1;
      if (a >= 0) {
        body.vx += areaPush[a * 3]!;
        body.vy += areaPush[a * 3 + 1]!;
        body.vz += areaPush[a * 3 + 2]!;
        if (cellPull > 0) cellForce(body, a, cellPull, margin);
      }
      const at = Math.min(fillBins, (r / fillReach) * fillBins);
      const bin = Math.min(fillBins - 1, Math.floor(at));
      const below = fillBelow[bin]! + (at - bin) * fillCount[bin]!;
      const target = radius * Math.cbrt(Math.min(1, below / Math.max(total, 1)));
      if (r < 1e-6) continue;
      const f = (target - r) * k;
      body.vx += (body.x / r) * f;
      body.vy += (body.y / r) * f;
      body.vz += (body.z / r) * f;
    }
  }

  /**
   * The notes without a place (`config.loose`): each has a slot of its own, fixed at the opening
   * (a direction round the body, and in the plane a row), and is drawn to where that direction
   * leaves the hull of the ramos, a little beyond: outside the map's body, never inside or between
   * ramos, spread evenly, the ones with relations on the side of their neighbours.
   */
  const loose = (() => {
    const list: number[] = [];
    if (clusterCount > 0) for (let i = 0; i < count; i += 1) if (clusterOf[i]! < 0) list.push(i);
    return Int32Array.from(list);
  })();
  const looseCount = loose.length;
  const slotDir = new Float64Array(looseCount * 3);
  const slotOut = new Float64Array(looseCount);
  // The hull's sampled directions (unit vectors) and its support along each, per tick.
  const hullCount = looseCount > 0 ? config.loose.directions : 0;
  const hullDir = new Float64Array(hullCount * 3);
  const hullSupport = new Float64Array(hullCount);
  for (let d = 0; d < hullCount; d += 1) {
    const [x, y, z] = dims === 2 ? circlePoint(d, hullCount, 0) : spherePoint(d, hullCount);
    hullDir.set([x, y, z], d * 3);
  }
  // Each ramo's spread (R80 and its farthest note), measured every few ticks.
  const areaR80 = new Float64Array(areaCount);
  const areaFar = new Float64Array(areaCount);
  const areaReachOf = new Float64Array(areaCount);
  const areaStart = new Int32Array(areaCount + 1);
  const areaFill = new Int32Array(areaCount);
  const spreadScratch = new Float64Array(looseCount > 0 ? count : 0);
  let statAge = 0;
  const looseCentre = [0, 0, 0];

  if (looseCount > 0) {
    // The slots, from the opening's places (the seeds or the remembered rest).
    const centre = [0, 0, 0];
    let placedHome = 0;
    for (let i = 0; i < count; i += 1) {
      if (clusterOf[i]! < 0) continue;
      for (let k = 0; k < 3; k += 1) centre[k]! += home[i * 3 + k]!;
      placedHome += 1;
    }
    for (let k = 0; k < 3; k += 1) centre[k]! /= Math.max(placedHome, 1);
    let reach = 0;
    for (let i = 0; i < count; i += 1)
      if (clusterOf[i]! >= 0)
        reach = Math.max(
          reach,
          Math.hypot(
            home[i * 3]! - centre[0]!,
            home[i * 3 + 1]! - centre[1]!,
            dims === 3 ? home[i * 3 + 2]! - centre[2]! : 0
          )
        );
    const link = forces.linkDistance;
    // Each loose note's lean: the direction of its placed neighbours' middle, if it has any.
    const lean = new Float64Array(looseCount * 3);
    const leaning: number[] = [];
    const leanWeight = new Float64Array(looseCount);
    loose.forEach((note, k) => {
      const sum = [0, 0, 0];
      let n = 0;
      for (let j = adjacencyStart[note]!; j < adjacencyStart[note + 1]!; j += 1) {
        const other = adjacency[j]!;
        if (clusterOf[other]! < 0) continue;
        for (let c = 0; c < 3; c += 1) sum[c]! += home[other * 3 + c]! - centre[c]!;
        n += 1;
      }
      if (dims === 2) sum[2] = 0;
      const length = Math.hypot(sum[0]!, sum[1]!, sum[2]!);
      if (n === 0 || length < 1e-9) return;
      lean.set([sum[0]! / length, sum[1]! / length, sum[2]! / length], k * 3);
      leanWeight[k] = n;
      leaning.push(k);
    });
    leaning.sort((p, q) => leanWeight[q]! - leanWeight[p]! || loose[p]! - loose[q]!);
    // The slots: the plane's rows of angles (a row holds notes `minArc` link distances apart),
    // or the sphere's evenly spread directions.
    const rowOf: number[] = [];
    const rowSize: number[] = [];
    if (dims === 2) {
      let left = looseCount;
      for (let row = 0; left > 0; row += 1) {
        const around =
          2 * Math.PI * (reach + (config.loose.clearance + row * config.loose.rowGap) * link);
        const size = Math.min(left, Math.max(3, Math.floor(around / (config.loose.minArc * link))));
        rowSize.push(size);
        for (let j = 0; j < size; j += 1) rowOf.push(row);
        left -= size;
      }
    }
    const slots = new Float64Array(looseCount * 3);
    const placeSlots = (phase: number) => {
      if (dims === 3) {
        for (let s = 0; s < looseCount; s += 1) slots.set(spherePoint(s, looseCount), s * 3);
        return;
      }
      let s = 0;
      rowSize.forEach((size, row) => {
        // Each further row turned half a step, so its notes stand between the inner row's.
        const turn = phase + (row % 2 ? Math.PI / size : 0);
        for (let j = 0; j < size; j += 1, s += 1) slots.set(circlePoint(j, size, turn), s * 3);
      });
    };
    const owner = new Int32Array(looseCount);
    const assign = () => {
      owner.fill(-1);
      let cost = 0;
      for (const k of leaning) {
        let best = -1;
        let score = -Infinity;
        for (let s = 0; s < looseCount; s += 1) {
          if (owner[s]! >= 0) continue;
          const facing =
            slots[s * 3]! * lean[k * 3]! +
            slots[s * 3 + 1]! * lean[k * 3 + 1]! +
            slots[s * 3 + 2]! * lean[k * 3 + 2]! -
            (dims === 2 ? 0.5 * rowOf[s]! : 0);
          if (facing > score) [score, best] = [facing, s];
        }
        owner[best] = k;
        cost += 1 - score;
      }
      let s = 0;
      for (let k = 0; k < looseCount; k += 1) {
        if (leanWeight[k]! > 0) continue;
        while (owner[s]! >= 0) s += 1;
        owner[s] = k;
      }
      return cost;
    };
    // The plane's first row turned to suit the leaning notes best.
    let phase = 0;
    if (dims === 2 && leaning.length > 0) {
      let least = Infinity;
      for (let t = 0; t < 12; t += 1) {
        const candidate = (t / 12) * ((2 * Math.PI) / rowSize[0]!);
        placeSlots(candidate);
        const cost = assign();
        if (cost < least - 1e-9) [least, phase] = [cost, candidate];
      }
    }
    placeSlots(phase);
    assign();
    for (let s = 0; s < looseCount; s += 1) {
      const k = owner[s]!;
      slotDir.set(slots.subarray(s * 3, s * 3 + 3), k * 3);
      slotOut[k] =
        dims === 2
          ? (rowOf[s]! * config.loose.rowGap +
              (livingHash(loose[k]!, -1, 9) - 0.5) * config.loose.jitter) *
            link
          : 0;
    }
  }

  /** Each ramo's R80 and farthest note from its centre (`areaSums`' centres), and its reach. */
  function measureAreas() {
    areaStart.fill(0);
    for (let i = 0; i < count; i += 1) {
      const a = areaOf(i);
      if (a >= 0) areaStart[a + 1]! += 1;
    }
    for (let a = 0; a < areaCount; a += 1) areaStart[a + 1]! += areaStart[a]!;
    areaFill.set(areaStart.subarray(0, areaCount));
    for (const body of bodies) {
      const a = areaOf(body.index);
      if (a < 0) continue;
      const n = areaSums[a * 5 + 3]!;
      spreadScratch[areaFill[a]!++] = Math.hypot(
        body.x - areaSums[a * 5]! / n,
        body.y - areaSums[a * 5 + 1]! / n,
        body.z - areaSums[a * 5 + 2]! / n
      );
    }
    const link = forces.linkDistance;
    for (let a = 0; a < areaCount; a += 1) {
      const spreads = spreadScratch.subarray(areaStart[a]!, areaStart[a + 1]!).sort();
      if (spreads.length === 0) {
        areaR80[a] = areaFar[a] = areaReachOf[a] = 0;
        continue;
      }
      areaR80[a] = spreads[Math.floor(0.8 * (spreads.length - 1))]!;
      areaFar[a] = spreads[spreads.length - 1]!;
      areaReachOf[a] = Math.max(
        config.loose.keepOut * areaR80[a]!,
        dims === 2 ? areaFar[a]! + config.loose.clearance * link : 0
      );
    }
  }

  function looseForce() {
    if (looseCount === 0 || elasticNet()) return;
    if (statAge <= 0) {
      measureAreas();
      statAge = config.loose.statTicks;
    }
    statAge -= 1;
    // The body's centre: the placed notes'.
    looseCentre.fill(0);
    let placedNow = 0;
    for (let c = 0; c < clusterCount; c += 1) {
      for (let k = 0; k < 3; k += 1) looseCentre[k]! += clusterSums[c * 5 + k]!;
      placedNow += clusterSums[c * 5 + 3]!;
    }
    if (placedNow === 0) return;
    for (let k = 0; k < 3; k += 1) looseCentre[k]! /= placedNow;
    const [cx, cy, cz] = looseCentre as [number, number, number];
    const ball =
      dims === 3 ? livingGlobeRadius(placed, forces.linkDistance) * (1 + config.loose.shell) : 0;
    for (let d = 0; d < hullCount; d += 1) {
      const vx = hullDir[d * 3]!;
      const vy = hullDir[d * 3 + 1]!;
      const vz = hullDir[d * 3 + 2]!;
      // The globe's ball is centred on the middle (its forces pull toward it).
      let support = dims === 3 ? ball - (cx * vx + cy * vy + cz * vz) : 0;
      for (let a = 0; a < areaCount; a += 1) {
        const n = areaSums[a * 5 + 3]!;
        if (!n) continue;
        const along =
          (areaSums[a * 5]! / n - cx) * vx +
          (areaSums[a * 5 + 1]! / n - cy) * vy +
          (areaSums[a * 5 + 2]! / n - cz) * vz;
        support = Math.max(support, along + areaReachOf[a]!);
      }
      hullSupport[d] = support;
    }
    const pull = config.loose.pull;
    for (let k = 0; k < looseCount; k += 1) {
      const body = bodies[loose[k]!]!;
      if (body.fx != null) continue;
      const ux = slotDir[k * 3]!;
      const uy = slotDir[k * 3 + 1]!;
      const uz = slotDir[k * 3 + 2]!;
      // Where the slot's direction leaves the hull: the sampled hull's polygon contains it.
      let out = Infinity;
      for (let d = 0; d < hullCount; d += 1) {
        const facing = ux * hullDir[d * 3]! + uy * hullDir[d * 3 + 1]! + uz * hullDir[d * 3 + 2]!;
        if (facing > 0.05) out = Math.min(out, hullSupport[d]! / facing);
      }
      if (!Number.isFinite(out)) continue;
      const r = out + slotOut[k]!;
      body.vx += (cx + ux * r - body.x) * pull;
      body.vy += (cy + uy * r - body.y) * pull;
      if (dims === 3) body.vz += (cz + uz * r - body.z) * pull;
    }
  }

  /** After a tick, no free loose note stands inside a ramo's `hardKeepOut` × R80. */
  function keepLooseOut() {
    if (looseCount === 0 || elasticNet()) return;
    const keep = config.loose.hardKeepOut;
    for (let k = 0; k < looseCount; k += 1) {
      const body = bodies[loose[k]!]!;
      if (body.fx != null) continue;
      for (let a = 0; a < areaCount; a += 1) {
        const n = areaSums[a * 5 + 3]!;
        const room = keep * areaR80[a]!;
        if (!n || room <= 0) continue;
        let dx = body.x - areaSums[a * 5]! / n;
        let dy = body.y - areaSums[a * 5 + 1]! / n;
        let dz = dims === 3 ? body.z - areaSums[a * 5 + 2]! / n : 0;
        let d = Math.hypot(dx, dy, dz);
        if (d >= room) continue;
        if (d < 1e-9)
          [dx, dy, dz, d] = [slotDir[k * 3]!, slotDir[k * 3 + 1]!, slotDir[k * 3 + 2]!, 1];
        const push = room / d - 1;
        body.x += dx * push;
        body.y += dy * push;
        if (dims === 3) body.z += dz * push;
        // Its speed inward is spent on the ramo's rim.
        const inward = (body.vx * dx + body.vy * dy + body.vz * dz) / d;
        if (inward < 0) {
          body.vx -= (dx / d) * inward;
          body.vy -= (dy / d) * inward;
          body.vz -= (dz / d) * inward;
        }
      }
    }
  }
  const isLoose = (index: number) => clusterCount > 0 && clusterOf[index]! < 0;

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
      distanceMax:
        forces.linkDistance *
        (dims === 3 && !elasticNet()
          ? config.globe.repulsionReach
          : config.manyBody.distanceMaxLinks),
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
    // The globe's free simulation is held by its ball (`ballForce`); elsewhere every note is
    // pulled to the middle.
    const ball = dims === 3 && !elasticNet();
    const gravity = forces.gravity > 0 && !ball;
    // The notes without a place keep their slots outside the body instead (`looseForce`).
    const pullOfGravity = (body: Body) => (isLoose(body.index) ? 0 : forces.gravity);
    simulation.force("x", gravity ? forceX<Body>(0).strength(pullOfGravity) : null);
    simulation.force("y", gravity ? forceY<Body>(0).strength(pullOfGravity) : null);
    simulation.force("z", gravity && dims === 3 ? forceZ<Body>(0).strength(pullOfGravity) : null);
    // The groups' sums first: the cluster pull and the bodies read them.
    const grouped = clusterCount > 0;
    simulation.force("groups", grouped ? sumGroups : null);
    simulation.force("cluster", forces.cluster > 0 && grouped ? clusterForce : null);
    // In the globe the ramos are cells of one ball instead (`cellForce`), packed, not apart, and its
    // topics soft lumps (`holdGroups`): pushed apart inside a ramo pressed into the ball, the topics
    // at its rim would be squeezed flat against the ball's edge.
    simulation.force("bodies", grouped && !elasticNet() && !ball ? bodyForce : null);
    simulation.force("ball", ball ? ballForce : null);
    simulation.force("shell", forces.shell > 0 && dims === 3 ? shellForce : null);
    simulation.force("anchor", forces.anchor > 0 ? anchorForce : null);
    simulation.force("loose", looseCount > 0 && grouped && !elasticNet() ? looseForce : null);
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

  /**
   * The picture slides toward the middle (`config.centring`): what the scene is given is the notes'
   * places less `shift`, which follows their centre (the notes with a place), and what it sends
   * back has `shift` added. A view-only translation, so the forces never feel it and a flat
   * picture moves exactly as without it. It holds still while a note is held, landing or pinned,
   * and in the elastic net (a designed picture keeps its place).
   */
  const shift = [0, 0, 0];
  function follow() {
    if (groupsHeld || held || gliding.size || pinnedSet.size || elasticNet()) return;
    let x = 0;
    let y = 0;
    let z = 0;
    let n = 0;
    for (const body of bodies) {
      if (!placedOf(body.index)) continue;
      x += body.x;
      y += body.y;
      z += body.z;
      n += 1;
    }
    if (n === 0) return;
    // On a coarse grid, so a place handed back and forth (x + shift - shift) is exactly itself.
    const snap = (value: number) => Math.round(value * 1024) / 1024;
    shift[0] = snap(shift[0]! + (x / n - shift[0]!) * config.centring);
    shift[1] = snap(shift[1]! + (y / n - shift[1]!) * config.centring);
    shift[2] = dims === 3 ? snap(shift[2]! + (z / n - shift[2]!) * config.centring) : 0;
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
      keepLooseOut();
      stepGlides();
      follow();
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
        out[i * 3] = body.x - shift[0]!;
        out[i * 3 + 1] = body.y - shift[1]!;
        out[i * 3 + 2] = dims === 3 ? body.z - shift[2]! : 0;
      }
      return out;
    },
    grab: (index, x, y, z) => grab(index, x + shift[0]!, y + shift[1]!, z + shift[2]!),
    drag(index, x, y, z) {
      if (held?.body.index !== index)
        return grab(index, x + shift[0]!, y + shift[1]!, z + shift[2]!);
      held.tx = x + shift[0]!;
      held.ty = y + shift[1]!;
      held.tz = dims === 3 ? z + shift[2]! : 0;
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
