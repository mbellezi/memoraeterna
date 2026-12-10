import { describe, expect, it } from "vitest";

import { createLivingPhysics } from "../../../../components/graph/living/physics";
import { branchConfig } from "./branch-config";
import {
  displacedHomes,
  elasticInit,
  pointerVelocity,
  readBranchPins,
  shiftsOf,
  writeBranchPins,
  type ElasticEdge,
  type PinStorage
} from "./branch-elastic";
import { frameStretch, shapeToFrame, stretchPoint, unstretchPoint } from "./branch-sigma";

/** A deterministic branch-like picture: three topics of 15 notes on discs, ~30 px apart, in gathered units of 1/scale. */
function picture() {
  let seed = 11;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const ids: string[] = [];
  const homes: number[] = [];
  const edges: ElasticEdge[] = [];
  const centres = [
    [-160, 0],
    [120, -90],
    [130, 110]
  ] as const;
  centres.forEach(([cx, cy], topic) => {
    for (let k = 0; k < 15; k += 1) {
      const angle = k * 2.399963;
      const r = 26 * Math.sqrt(k + 0.5);
      ids.push(`t${topic}n${k}`);
      homes.push((cx + Math.cos(angle) * r) / 100, (cy + Math.sin(angle) * r) / 100);
    }
  });
  for (let i = 0; i < ids.length; i += 1) {
    const topic = Math.floor(i / 15);
    for (let n = 0; n < 2; n += 1) {
      const j = topic * 15 + Math.floor(random() * 15);
      if (j !== i) edges.push({ a: ids[i]!, b: ids[j]!, suggested: n === 1 });
    }
  }
  edges.push(
    { a: "t0n0", b: "t1n0", suggested: false },
    { a: "t1n1", b: "t2n0", suggested: false }
  );
  return { ids, homes: Float32Array.from(homes), edges, space: { scale: 100, unit: 1.5 } };
}

const at = (positions: Float32Array, i: number) => [positions[i * 3]!, positions[i * 3 + 1]!];
const apart = (a: number[], b: number[]) => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!);

describe("the elastic net's feel (the preset in branch-config)", () => {
  it("holds still until pulled, brings the neighbourhood along while held, keeps the far notes and rests soon after the release (shares printed)", () => {
    const { ids, homes, edges, space } = picture();
    const init = elasticInit({ ids, homes, edges, pins: new Map(), space });
    const physics = createLivingPhysics(init);
    const seeds = init.seeds!;
    // Still: nothing moves without a pull.
    for (let tick = 0; tick < 60; tick += 1) physics.tick();
    let still = 0;
    for (let i = 0; i < ids.length; i += 1)
      still = Math.max(still, apart(at(physics.positions(), i), at(seeds, i)));
    expect(still).toBeLessThan(1e-3);
    // The hub of the first topic, pulled 120 px in half a second.
    const degree = new Map<number, Set<number>>();
    for (let e = 0; e < init.edges.length; e += 2) {
      const [a, b] = [init.edges[e]!, init.edges[e + 1]!];
      degree.set(a, (degree.get(a) ?? new Set()).add(b));
      degree.set(b, (degree.get(b) ?? new Set()).add(a));
    }
    const hub = [...degree].sort((x, y) => y[1].size - x[1].size || x[0] - y[0])[0]![0];
    const near = [...degree.get(hub)!];
    const hop2 = [...new Set(near.flatMap((n) => [...degree.get(n)!]))].filter(
      (i) => i !== hub && !near.includes(i)
    );
    const far = ids
      .map((_, i) => i)
      .filter((i) => i !== hub && !near.includes(i) && !hop2.includes(i));
    const [hx, hy] = at(seeds, hub);
    // The far notes (three relations or more away), watched at every tick: a share of the pull.
    let farMost = 0;
    const watchFar = () => {
      const p = physics.positions();
      const by = Math.max(apart(at(p, hub), at(seeds, hub)), 60);
      for (const i of far) farMost = Math.max(farMost, apart(at(p, i), at(seeds, i)) / by);
    };
    physics.grab(hub, hx!, hy!, 0);
    expect(at(physics.positions(), hub)).toEqual([hx, hy]);
    for (let tick = 1; tick <= 30; tick += 1) {
      physics.drag(hub, hx! + tick * 4, hy!, 0);
      physics.tick();
      watchFar();
    }
    let positions = physics.positions();
    const pulled = positions[hub * 3]! - hx!;
    const along = (n: number) => (positions[n * 3]! - seeds[n * 3]!) / pulled;
    const follow = near.reduce((sum, n) => sum + along(n), 0) / near.length;
    const second =
      hop2.reduce((sum, n) => sum + apart(at(positions, n), at(seeds, n)), 0) /
      hop2.length /
      pulled;
    const farMoved = Math.max(...far.map((i) => apart(at(positions, i), at(seeds, i))));
    physics.release(hub, { x: 2, y: 0, z: 0 }, true);
    // Still: the frame after which no note moves further than `stillPx` in a tick.
    let ticks = 0;
    let lastMove = 0;
    let previous = physics.positions().slice();
    const series = near.map(() => [] as number[]);
    for (; ticks < 600; ticks += 1) {
      const rest = physics.tick();
      positions = physics.positions();
      let moved = 0;
      for (let i = 0; i < ids.length; i += 1)
        moved = Math.max(moved, apart(at(positions, i), at(previous, i)));
      if (moved > branchConfig.elastic.stillPx) lastMove = ticks + 1;
      near.forEach((n, k) => series[k]!.push(positions[n * 3]! - previous[n * 3]!));
      previous = positions.slice();
      watchFar();
      if (rest) break;
    }
    // A swing: within the first second and a half a neighbour's motion along the pull turns back.
    const swung = series.filter((steps) => {
      const early = steps.slice(0, 90);
      return early.some((v) => v > 0.1) && early.some((v) => v < -0.1);
    }).length;
    let drift = 0;
    for (const i of far) drift = Math.max(drift, apart(at(positions, i), at(seeds, i)));
    console.info(
      `branch elastic: while held, neighbours follow ${(follow * 100).toFixed(0)} %, two hops ${(second * 100).toFixed(1)} %, far ≤ ${farMoved.toFixed(1)} px of ${pulled.toFixed(0)} (≤ ${(farMost * 100).toFixed(2)} % at any time); ` +
        `still ${((lastMove * 16) / 1000).toFixed(2)} s after release, rest ${((ticks * 16) / 1000).toFixed(2)} s; ` +
        `${swung}/${near.length} swung; far drift ${drift.toFixed(2)} px; pinned ${Array.from(physics.pinned()).join(",")}`
    );
    // While held the neighbourhood is soft (`elastic` in the physics' configuration): the direct
    // neighbours come along a third to a half of the way, two hops a tenth, the rest stays.
    expect(follow).toBeGreaterThan(0.3);
    expect(follow).toBeLessThan(0.5);
    expect(second).toBeGreaterThan(0.08);
    expect(second).toBeLessThan(0.15);
    expect(farMost).toBeLessThan(0.015);
    expect(farMoved).toBeLessThan(pulled * 0.015);
    // The net's springs act at constant strength (`physics.ts`): no creep as a heat cools.
    expect((lastMove * 16) / 1000).toBeLessThan(2.5);
    expect((ticks * 16) / 1000).toBeLessThan(2.5);
    expect(swung).toBeGreaterThanOrEqual(1);
    expect(drift).toBeLessThan(0.5);
    expect(Array.from(physics.pinned())).toEqual([hub]);
  });

  it("leaves the neighbours leaning toward a note left far from home: the one-relation ones most, two hops a little, three hops not at all (shares printed)", () => {
    const base = picture();
    // Three notes held by a single relation to one note of the first topic, around it.
    const centre = 5;
    const ids = [...base.ids];
    const homes = Array.from(base.homes);
    const edges = [...base.edges];
    for (let k = 0; k < 3; k += 1) {
      ids.push(`leaf${k}`);
      homes.push(
        homes[centre * 2]! + Math.cos(k * 2.1) * 0.3,
        homes[centre * 2 + 1]! + Math.sin(k * 2.1) * 0.3
      );
      edges.push({ a: ids[centre]!, b: `leaf${k}`, suggested: false });
    }
    const init = elasticInit({
      ids,
      homes: Float32Array.from(homes),
      edges,
      pins: new Map(),
      space: base.space
    });
    const physics = createLivingPhysics(init);
    const seeds = init.seeds!;
    const near = new Map<number, Set<number>>();
    for (let e = 0; e < init.edges.length; e += 2) {
      const [a, b] = [init.edges[e]!, init.edges[e + 1]!];
      near.set(a, (near.get(a) ?? new Set()).add(b));
      near.set(b, (near.get(b) ?? new Set()).add(a));
    }
    const hops = new Map([[centre, 0]]);
    for (let frontier = [centre], hop = 1; frontier.length > 0; hop += 1) {
      const next: number[] = [];
      for (const note of frontier)
        for (const other of near.get(note) ?? [])
          if (!hops.has(other)) {
            hops.set(other, hop);
            next.push(other);
          }
      frontier = next;
    }
    // Pulled ~125 px in half a second and left there.
    const [hx, hy] = at(seeds, centre);
    physics.grab(centre, hx!, hy!, 0);
    for (let tick = 1; tick <= 30; tick += 1) {
      physics.drag(centre, hx! + tick * 4, hy! + tick, 0);
      physics.tick();
    }
    physics.release(centre, { x: 0, y: 0, z: 0 }, true);
    const leaves = [0, 1, 2].map((k) => ids.length - 3 + k);
    const paths = leaves.map(() => [] as number[]);
    let ticks = 0;
    for (; ticks < 600; ticks += 1) {
      const rest = physics.tick();
      const positions = physics.positions();
      leaves.forEach((leaf, k) => paths[k]!.push(positions[leaf * 3]!));
      if (rest) break;
    }
    const positions = physics.positions();
    const pulled = apart(at(positions, centre), at(seeds, centre));
    const share = (i: number) => apart(at(positions, i), at(seeds, i)) / pulled;
    const single = [...near.get(centre)!].filter((n) => near.get(n)!.size === 1).map(share);
    const connected = [...near.get(centre)!].filter((n) => near.get(n)!.size >= 3).map(share);
    const second = [...hops].filter(([, hop]) => hop === 2).map(([i]) => share(i));
    const beyond = [...hops].filter(([, hop]) => hop >= 3).map(([i]) => share(i));
    const mean = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length;
    // The swings on the way: turns of a leaf's motion along the pull, each over half a px.
    const swings = paths.map((path) => {
      let turns = 0;
      let extreme = path[0]!;
      let rising = true;
      for (const x of path) {
        if (rising ? x > extreme : x < extreme) extreme = x;
        else if (Math.abs(x - extreme) > 0.5) {
          turns += 1;
          rising = !rising;
          extreme = x;
        }
      }
      return turns;
    });
    // No residual jitter: ticked on past its rest, nothing moves.
    const before = physics.positions().slice();
    for (let tick = 0; tick < 60; tick += 1) physics.tick();
    let jitter = 0;
    for (let i = 0; i < ids.length; i += 1)
      jitter = Math.max(jitter, apart(at(physics.positions(), i), at(before, i)));
    const percent = (values: number[]) => values.map((v) => `${(v * 100).toFixed(1)}`).join("/");
    console.info(
      `branch elastic lean: pulled ${pulled.toFixed(0)} px; one-relation neighbours ${percent(single)} %, ` +
        `well-connected ${percent(connected)} %, two hops ≤ ${(Math.max(...second) * 100).toFixed(2)} %, ` +
        `three+ hops ≤ ${(Math.max(...beyond) * 100).toFixed(2)} %; swings ${swings.join("/")}; ` +
        `rest ${((ticks * 16) / 1000).toFixed(2)} s; jitter ${jitter.toExponential(1)} px`
    );
    expect(single.length).toBeGreaterThanOrEqual(3);
    for (const value of single) {
      expect(value).toBeGreaterThan(0.08);
      expect(value).toBeLessThan(0.3);
    }
    expect(mean(single)).toBeGreaterThan(0.1);
    expect(mean(single)).toBeLessThan(0.25);
    expect(connected.length).toBeGreaterThan(0);
    expect(mean(connected)).toBeLessThan(mean(single));
    expect(Math.max(...second)).toBeGreaterThan(0.002);
    expect(Math.max(...second)).toBeLessThan(0.05);
    expect(Math.max(...beyond)).toBeLessThan(0.01);
    expect(Math.max(...swings)).toBeGreaterThanOrEqual(1);
    expect(Math.max(...swings)).toBeLessThanOrEqual(3);
    expect((ticks * 16) / 1000).toBeLessThan(2.5);
    // Under what the canvas counts as a move (`stillPx`): the worker stops ticking at rest anyway.
    expect(jitter).toBeLessThan(branchConfig.elastic.stillPx);
  });
});

describe("the spaces of the elastic branch", () => {
  it("stretches a gathered point to the frame and back, exactly where the frame needs no stretch", () => {
    const tall = Float32Array.from([0, 0, 10, 0, 0, 100, 10, 100, 5, 50]);
    const stretch = frameStretch(tall, { width: 1000, height: 400 });
    expect(stretch.fx).toBeGreaterThan(1);
    expect(stretch.fy).toBe(1);
    const shaped = shapeToFrame(tall, { width: 1000, height: 400 });
    for (let i = 0; i < tall.length; i += 2) {
      const point = stretchPoint(stretch, tall[i]!, tall[i + 1]!);
      expect(point.x).toBeCloseTo(shaped[i]!, 4);
      expect(point.y).toBe(shaped[i + 1]);
      const back = unstretchPoint(stretch, point.x, point.y);
      expect(back.x).toBeCloseTo(tall[i]!, 9);
      expect(back.y).toBe(tall[i + 1]);
    }
    // A point outside the homes' extent (a note pulled away) is stretched by the same map.
    const out = stretchPoint(stretch, 40, 130);
    expect(unstretchPoint(stretch, out.x, out.y).x).toBeCloseTo(40, 9);
    expect(frameStretch([3, 4], { width: 900, height: 500 })).toEqual({
      cx: 0,
      cy: 0,
      fx: 1,
      fy: 1
    });
  });

  it("seeds the net where the notes are drawn, each relation at its drawn length, the pinned notes at their shifted places", () => {
    const { ids, homes, edges, space } = picture();
    const pins = new Map([["t0n3", { dx: 0.2, dy: -0.1 }]]);
    const init = elasticInit({ ids, homes, edges, pins, space });
    expect(init.start).toBe("rest");
    expect(init.dims).toBe(2);
    expect(init.seeds![3 * 3]).toBeCloseTo(homes[3 * 2]! * space.scale, 4);
    expect(init.seeds![3 * 3 + 2]).toBe(0);
    for (let e = 0; e < init.weights.length; e += 1) {
      const [a, b] = [init.edges[e * 2]!, init.edges[e * 2 + 1]!];
      const drawn = Math.hypot(
        (homes[b * 2]! - homes[a * 2]!) * space.scale,
        (homes[b * 2 + 1]! - homes[a * 2 + 1]!) * space.scale
      );
      expect(init.restLengths![e]).toBeCloseTo(drawn, 3);
    }
    expect(Array.from(init.pins)).toEqual([
      3,
      Math.fround((homes[6]! + 0.2 * space.unit) * space.scale),
      Math.fround((homes[7]! - 0.1 * space.unit) * space.scale),
      0
    ]);
    expect(init.forces).toMatchObject({ repulsion: 0, gravity: 0, cluster: 0 });
    expect(init.forces.anchor).toBeGreaterThan(0);
    // The collision never reaches two homes: half the nearest two's distance at most.
    let nearest = Infinity;
    for (let i = 0; i < ids.length; i += 1)
      for (let j = i + 1; j < ids.length; j += 1)
        nearest = Math.min(
          nearest,
          Math.hypot(homes[j * 2]! - homes[i * 2]!, homes[j * 2 + 1]! - homes[i * 2 + 1]!) *
            space.scale
        );
    expect(init.forces.collide * 2).toBeLessThan(nearest);
    // A note no relation reaches, and an edge to a note not drawn, cost nothing.
    const lone = elasticInit({
      ids: ["a", "b"],
      homes: [0, 0, 0.1, 0],
      edges: [
        { a: "a", b: "missing", suggested: false },
        { a: "a", b: "a", suggested: false }
      ],
      pins: new Map(),
      space
    });
    expect(lone.edges).toHaveLength(0);
    expect(lone.forces.collide * 2).toBeLessThan(10);
  });

  it("keeps a pinned note as a shift from its home, which survives new homes, and round-trips through the net's space", () => {
    const { ids, homes, edges, space } = picture();
    const physics = createLivingPhysics(elasticInit({ ids, homes, edges, pins: new Map(), space }));
    const [x, y] = at(physics.positions(), 9);
    physics.grab(9, x!, y!, 0);
    for (let tick = 1; tick <= 20; tick += 1) {
      physics.drag(9, x! + tick * 3, y! - tick * 2, 0);
      physics.tick();
    }
    physics.release(9, { x: 0, y: 0, z: 0 }, true);
    for (let tick = 0; tick < 600 && !physics.tick(); tick += 1);
    const positions = physics.positions();
    const shifts = shiftsOf({ ids, positions, homes, pinned: physics.pinned(), space });
    expect([...shifts.keys()]).toEqual([ids[9]]);
    const placed = displacedHomes(homes, ids, shifts, space.unit);
    expect(placed[18]! * space.scale).toBeCloseTo(positions[27]!, 2);
    expect(placed[19]! * space.scale).toBeCloseTo(positions[28]!, 2);
    // New homes (another spacing): the note keeps its shift from its own new home.
    const moved = Float32Array.from(homes, (value, i) => value * 1.2 + (i % 2 === 0 ? 0.3 : 0));
    const again = displacedHomes(moved, ids, shifts, space.unit);
    expect(again[18]! - moved[18]!).toBeCloseTo(placed[18]! - homes[18]!, 5);
    expect(again[19]! - moved[19]!).toBeCloseTo(placed[19]! - homes[19]!, 5);
    expect(again[20]).toBe(moved[20]);
    // A net seeded with it pinned draws it where it was left, from the first frame.
    const seeded = createLivingPhysics(
      elasticInit({ ids, homes: moved, edges, pins: shifts, space })
    );
    expect(at(seeded.positions(), 9)[0]).toBeCloseTo(again[18]! * space.scale, 2);
    expect(Array.from(seeded.pinned())).toEqual([9]);
  });
});

describe("the pointer's throw", () => {
  it("is the travel over the last stretch of the path, per physics tick, and nothing after a pause", () => {
    const window = branchConfig.elastic.throwWindowMs;
    const tick = branchConfig.elastic.tickMs;
    const path = [0, 16, 32, 48, 64, 80].map((t) => ({ t, x: t / 2, y: -t / 4 }));
    const velocity = pointerVelocity(path, 80);
    expect(velocity.x).toBeCloseTo(tick / 2, 6);
    expect(velocity.y).toBeCloseTo(-tick / 4, 6);
    // Only the last `throwWindowMs`: an old fast start does not count.
    const late = pointerVelocity([{ t: 0, x: -500, y: 0 }, ...path.slice(2)], 80);
    expect(late.x).toBeCloseTo(tick / 2, 6);
    // Held still before the release: the throw dies with the pause.
    expect(pointerVelocity(path, 80 + window + 1)).toEqual({ x: 0, y: 0 });
    const slowed = pointerVelocity(path, 80 + window / 2);
    expect(slowed.x).toBeLessThan(velocity.x);
    expect(pointerVelocity([{ t: 5, x: 1, y: 1 }], 5)).toEqual({ x: 0, y: 0 });
  });
});

describe("the pins kept between openings", () => {
  const memory = (initial: string | null = null) => {
    let value = initial;
    const storage: PinStorage & { value: () => string | null } = {
      getItem: () => value,
      setItem: (_key, next) => {
        value = next;
      },
      value: () => value
    };
    return storage;
  };

  it("keeps each branch's shifts under one versioned key, newest branch first, and forgets a branch with none", () => {
    const storage = memory();
    writeBranchPins(storage, "topic:a", new Map([["n1", { dx: 0.25, dy: -0.5 }]]));
    writeBranchPins(storage, "topic:b", new Map([["n2", { dx: 1, dy: 1 }]]));
    expect(readBranchPins(storage, "topic:a")).toEqual(new Map([["n1", { dx: 0.25, dy: -0.5 }]]));
    expect(readBranchPins(storage, "topic:b").get("n2")).toEqual({ dx: 1, dy: 1 });
    expect(JSON.parse(storage.value()!).scopes.map((s: { key: string }) => s.key)).toEqual([
      "topic:b",
      "topic:a"
    ]);
    expect(branchConfig.elastic.storage.key).toMatch(/v1$/u);
    writeBranchPins(storage, "topic:a", new Map());
    expect(readBranchPins(storage, "topic:a").size).toBe(0);
    expect(JSON.parse(storage.value()!).scopes).toHaveLength(1);
  });

  it("bounds the branches, the notes of each and a shift's size", () => {
    const { scopes, notes, maxShift } = branchConfig.elastic.storage;
    const storage = memory();
    for (let k = 0; k < scopes + 5; k += 1)
      writeBranchPins(storage, `topic:${k}`, new Map([["n", { dx: 0.1, dy: 0.1 }]]));
    const kept = JSON.parse(storage.value()!).scopes as { key: string }[];
    expect(kept).toHaveLength(scopes);
    expect(kept[0]!.key).toBe(`topic:${scopes + 4}`);
    expect(readBranchPins(storage, "topic:0").size).toBe(0);
    const many = new Map(
      Array.from(
        { length: notes + 10 },
        (_, k) => [`n${k}`, { dx: maxShift * 3, dy: -0.1 }] as const
      )
    );
    writeBranchPins(storage, "topic:many", many);
    const read = readBranchPins(storage, "topic:many");
    expect(read.size).toBe(notes);
    expect(read.get("n0")).toEqual({ dx: maxShift, dy: -0.1 });
  });

  it("reads garbage as no pins and never throws, on read or write", () => {
    for (const raw of [
      "not json",
      "null",
      "[]",
      '{"scopes":7}',
      '{"scopes":[null,{"key":3},{"key":"topic:x","pins":[]},{"key":"topic:x","pins":{"a":[1]}}]}',
      '{"scopes":[{"key":"topic:x","pins":{"a":["1",2],"b":[1e9,0],"c":[null,0],"":[0,0],"d":[0.5,0.25]}}]}'
    ]) {
      const storage = memory(raw);
      const read = readBranchPins(storage, "topic:x");
      expect([...read.keys()].filter((id) => id !== "d")).toEqual([]);
    }
    expect(
      readBranchPins(
        memory('{"scopes":[{"key":"topic:x","pins":{"d":[0.5,0.25]}}]}'),
        "topic:x"
      ).get("d")
    ).toEqual({ dx: 0.5, dy: 0.25 });
    const refusing: PinStorage = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("full");
      }
    };
    expect(readBranchPins(refusing, "topic:x").size).toBe(0);
    expect(() =>
      writeBranchPins(refusing, "topic:x", new Map([["a", { dx: 0, dy: 0 }]]))
    ).not.toThrow();
    expect(readBranchPins(null, "topic:x").size).toBe(0);
    expect(() => writeBranchPins(null, "topic:x", new Map())).not.toThrow();
    // A non-finite shift is not kept.
    const storage = memory();
    writeBranchPins(storage, "topic:y", new Map([["a", { dx: Number.NaN, dy: 0 }]]));
    expect(readBranchPins(storage, "topic:y").size).toBe(0);
  });
});
