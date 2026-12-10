import { describe, expect, it } from "vitest";
import { livingPhysicsConfig } from "./physics-config";
import { livingGlobeRadius, livingSeeds, livingShellRadius } from "./seeds";

/** Areas of different sizes: area a holds `sizes[a]` notes in clusters of 10, then `orphans` loose notes. */
function input(dims: 2 | 3, sizes: number[], orphans = 0) {
  const cluster: number[] = [];
  const clusterArea: number[] = [];
  sizes.forEach((size, area) => {
    for (let n = 0; n < size; n += 1) {
      if (n % 10 === 0) clusterArea.push(area);
      cluster.push(clusterArea.length - 1);
    }
  });
  for (let n = 0; n < orphans; n += 1) cluster.push(-1);
  return {
    dims,
    count: cluster.length,
    cluster: Int32Array.from(cluster),
    clusterArea: Int32Array.from(clusterArea),
    linkDistance: 30
  } as const;
}

const point = (seeds: Float32Array, i: number) => [
  seeds[i * 3]!,
  seeds[i * 3 + 1]!,
  seeds[i * 3 + 2]!
];
const centre = (seeds: Float32Array, notes: number[]) =>
  [0, 1, 2].map((k) => notes.reduce((sum, i) => sum + seeds[i * 3 + k]!, 0) / notes.length);
const notesOf = (data: ReturnType<typeof input>, pick: (cluster: number) => boolean) =>
  [...data.cluster.keys()].filter((i) => data.cluster[i]! >= 0 && pick(data.cluster[i]!));
const extent = (seeds: Float32Array, notes: number[]) => {
  const c = centre(seeds, notes);
  return Math.max(...notes.map((i) => Math.hypot(...point(seeds, i).map((v, k) => v - c[k]!))));
};

describe("the living graph's seeds (F7)", () => {
  it.each([2, 3] as const)("are deterministic and finite in %iD", (dims) => {
    const data = input(dims, [120, 60, 200, 30], 12);
    const seeds = livingSeeds(data);
    expect(seeds).toHaveLength(data.count * 3);
    expect(seeds.every(Number.isFinite)).toBe(true);
    expect(Array.from(livingSeeds(data))).toEqual(Array.from(seeds));
    if (dims === 2) expect(seeds.filter((_, i) => i % 3 === 2).every((z) => z === 0)).toBe(true);
  });

  it("puts the biggest area nearest the middle of the disc and the loose notes on a ring outside", () => {
    const data = input(2, [120, 60, 200, 30], 24);
    const seeds = livingSeeds(data);
    const distances = [0, 1, 2, 3].map((area) =>
      Math.hypot(
        ...centre(
          seeds,
          notesOf(data, (c) => data.clusterArea[c] === area)
        )
      )
    );
    expect(Math.min(...distances)).toBe(distances[2]);
    const placed = notesOf(data, () => true);
    const outer = Math.max(...placed.map((i) => Math.hypot(...point(seeds, i))));
    for (let i = data.count - 24; i < data.count; i += 1)
      expect(Math.hypot(...point(seeds, i))).toBeGreaterThan(outer);
  });

  it("keeps a cluster's notes together, nearer each other than to another cluster", () => {
    const data = input(2, [100, 100]);
    const seeds = livingSeeds(data);
    const a = notesOf(data, (c) => c === 0);
    const b = notesOf(data, (c) => c === 7);
    const ca = centre(seeds, a);
    const cb = centre(seeds, b);
    expect(extent(seeds, a)).toBeLessThan(Math.hypot(ca[0]! - cb[0]!, ca[1]! - cb[1]!));
  });

  it("grows an area as √n on the disc and a cluster as ∛n in the ball", () => {
    const flat = (size: number) => {
      const data = input(2, [size]);
      return extent(
        livingSeeds(data),
        notesOf(data, () => true)
      );
    };
    expect(flat(400) / flat(100)).toBeGreaterThan(1.6);
    expect(flat(400) / flat(100)).toBeLessThan(2.4);
    const ball = (size: number) => {
      const data = {
        dims: 3 as const,
        count: size,
        cluster: new Int32Array(size),
        clusterArea: Int32Array.from([0]),
        linkDistance: 30
      };
      return extent(livingSeeds(data), [...Array(size).keys()]);
    };
    expect(ball(800) / ball(100)).toBeGreaterThan(1.6);
    expect(ball(800) / ball(100)).toBeLessThan(2.4);
  });

  it("fills the globe's ball evenly, shared out in adjacent areas: the biggest in the middle, loose notes in a thin layer just beyond", () => {
    const sizes = [300, 200, 150, 100, 100, 80, 60, 50, 40, 30, 20];
    const data = input(3, sizes, 30);
    const seeds = livingSeeds(data);
    const placed = notesOf(data, () => true);
    const middle = centre(seeds, placed);
    const radii = placed.map((i) => Math.hypot(...point(seeds, i))).sort((a, b) => a - b);
    const ball = radii[Math.floor(0.95 * (radii.length - 1))]!;
    const inner = radii.filter((r) => r < 0.5 * ball).length / radii.length;
    // Four shells of equal volume hold about as many notes each.
    const shells = [0, 0, 0, 0];
    for (const r of radii)
      if (r <= ball) shells[Math.min(3, Math.floor(4 * (r / ball) ** 3))]! += 1;
    const spreads = [0, 1, 2].map((k) =>
      Math.sqrt(
        placed.reduce((sum, i) => sum + (seeds[i * 3 + k]! - middle[k]!) ** 2, 0) / placed.length
      )
    );
    const areaNotes = sizes.map((_, area) => notesOf(data, (c) => data.clusterArea[c] === area));
    const centres = areaNotes.map((notes) => Math.hypot(...centre(seeds, notes)) / ball);
    // Compact cells: an area's notes sit nearer its own centre than any other area's.
    const astray = areaNotes.map((notes, area) => {
      const own = centre(seeds, notes);
      const others = areaNotes.filter((_, other) => other !== area).map((n) => centre(seeds, n));
      const room = (n: number[]) => (ball * Math.cbrt(n.length / placed.length)) ** 2;
      const power = (i: number, c: number[], r2: number) =>
        point(seeds, i).reduce((sum, v, k) => sum + (v - c[k]!) ** 2, 0) - r2;
      return (
        notes.filter((i) =>
          others.some(
            (c, k) =>
              power(i, c, room(areaNotes.filter((_, o) => o !== area)[k]!)) <
              power(i, own, room(notes))
          )
        ).length / notes.length
      );
    });
    console.info(
      `living seeds (globe): R95 ${(ball / livingGlobeRadius(placed.length, data.linkDistance)).toFixed(2)} R; ${(inner * 100).toFixed(1)} % inside R95/2; shells ${shells.join("/")}; ` +
        `spreads ${spreads.map((v) => v.toFixed(0)).join("/")}; area centres / R95 ${centres.map((c) => c.toFixed(2)).join(", ")}; astray ≤ ${(Math.max(...astray) * 100).toFixed(1)} %`
    );
    // A round, evenly filled ball: no flat disc, no empty core, no hollow shell, no pile in the middle.
    expect(Math.max(...spreads) / Math.min(...spreads)).toBeLessThan(1.05);
    expect(inner).toBeGreaterThan(0.1);
    expect(inner).toBeLessThan(0.16);
    const meanShell = shells.reduce((sum, v) => sum + v, 0) / 4;
    for (const notes of shells) expect(Math.abs(notes / meanShell - 1)).toBeLessThan(0.15);
    expect(Math.hypot(...middle) / ball).toBeLessThan(0.02);
    // The biggest area nearest the middle (a ball holding 27 % of the notes in the very middle
    // would leave the others a thin rind; its cell leans off the centre instead).
    expect(centres[0]).toBeLessThan(0.5);
    expect(Math.min(...centres.slice(1))).toBeGreaterThan(centres[0]!);
    expect(Math.max(...centres)).toBeGreaterThan(0.6);
    expect(Math.max(...astray)).toBeLessThan(0.1);
    expect(ball).toBeLessThan(livingGlobeRadius(placed.length, data.linkDistance));
    expect(ball).toBeGreaterThan(livingGlobeRadius(placed.length, data.linkDistance) * 0.95);
    const outer = radii.at(-1)!;
    for (let i = data.count - 30; i < data.count; i += 1) {
      expect(Math.hypot(...point(seeds, i))).toBeGreaterThan(outer);
      expect(Math.hypot(...point(seeds, i))).toBeLessThanOrEqual(
        outer * (1 + livingPhysicsConfig.globe.layer) + 1e-3
      );
    }
  });

  it("copes with no notes, clusters without an area, and stray cluster numbers", () => {
    expect(livingSeeds({ ...input(3, []), count: 0 })).toHaveLength(0);
    const seeds = livingSeeds({
      dims: 2,
      count: 4,
      cluster: Int32Array.from([0, 0, 1, 9]),
      clusterArea: Int32Array.from([-1, 0]),
      linkDistance: 30
    });
    expect(seeds.every(Number.isFinite)).toBe(true);
    expect(livingShellRadius(400, 30)).toBeGreaterThan(livingShellRadius(100, 30));
    expect(livingGlobeRadius(800, 30) / livingGlobeRadius(100, 30)).toBeCloseTo(2, 5);
    expect(livingGlobeRadius(1000, 30)).toBeCloseTo(30 * livingPhysicsConfig.globe.radius * 10, 5);
  });
});
