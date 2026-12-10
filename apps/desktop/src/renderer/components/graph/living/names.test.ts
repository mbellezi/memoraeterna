import { describe, expect, it } from "vitest";

import { boxesOverlap, LabelKind } from "./labels";
import { nameBudget } from "./lod";
import { buildModel } from "./model";
import { Names, type NameFrame } from "./names";
import { livingSceneConfig as config } from "./scene-config";
import type { LivingData } from "./types";

// A small library on a plane: three areas, two topics each, 240 notes with a few hubs.
function library(): { data: LivingData; world: Float32Array } {
  let state = 11;
  const random = () => (state = (state * 1664525 + 1013904223) >>> 0) / 4294967296;
  const areas = [0, 1, 2].map((k) => ({ id: `a${k}`, label: `Área número ${k}`, hue: k }));
  const clusters = Array.from({ length: 6 }, (_, k) => ({
    id: `c${k}`,
    label: `Tópico ${k}`,
    area: Math.floor(k / 2),
    size: 40
  }));
  const nodes = Array.from({ length: 240 }, (_, k) => ({
    id: `n${k}`,
    label: `Uma nota de número ${k} sobre o tempo`,
    cluster: k % 6,
    degree: Math.floor(1 / (0.04 + random() * 0.6))
  }));
  const world = new Float32Array(240 * 2);
  nodes.forEach((node, k) => {
    const c = node.cluster;
    const angle = (c / 6) * Math.PI * 2;
    world[2 * k] = Math.cos(angle) * 300 + (random() - 0.5) * 220;
    world[2 * k + 1] = Math.sin(angle) * 300 + (random() - 0.5) * 220;
  });
  return { data: { key: "t", areas, clusters, nodes, edges: [] }, world };
}

const width = 1200;
const height = 800;

function frameAt(data: LivingData, world: Float32Array, zoom: number, elapsed = 16): NameFrame {
  const n = data.nodes.length;
  const x = new Float32Array(n);
  const y = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    x[i] = width / 2 + world[2 * i]! * zoom;
    y[i] = height / 2 + world[2 * i + 1]! * zoom;
  }
  const middle = (members: number[]) => {
    let sx = 0;
    let sy = 0;
    for (const i of members) {
      sx += x[i]!;
      sy += y[i]!;
    }
    const cx = sx / members.length;
    const cy = sy / members.length;
    let spread = 0;
    for (const i of members) spread += (x[i]! - cx) ** 2 + (y[i]! - cy) ** 2;
    return [cx, cy, Math.sqrt(spread / members.length)] as const;
  };
  const group = (count: number, of: (i: number) => number) => {
    const xs = new Float32Array(count);
    const ys = new Float32Array(count);
    const rs = new Float32Array(count);
    for (let g = 0; g < count; g += 1) {
      const members = data.nodes.flatMap((_, i) => (of(i) === g ? [i] : []));
      [xs[g], ys[g], rs[g]] = middle(members);
    }
    return [xs, ys, rs] as const;
  };
  const [clusterX, clusterY, clusterRadius] = group(6, (i) => data.nodes[i]!.cluster);
  const [areaX, areaY, areaRadius] = group(3, (i) => Math.floor(data.nodes[i]!.cluster / 2));
  return {
    width,
    height,
    x,
    y,
    radius: new Float32Array(n).fill(3),
    live: new Uint8Array(n).fill(1),
    spacing: new Float32Array(n).fill(30 * zoom),
    far: new Float32Array(n),
    strength: new Float32Array(n).fill(1),
    scale: new Float32Array(n).fill(1),
    inside: 0,
    forced: new Uint8Array(n),
    nameAll: false,
    clusterX,
    clusterY,
    clusterRadius,
    areaX,
    areaY,
    areaRadius,
    areaStrength: new Float32Array(3).fill(1),
    areaFar: new Float32Array(3),
    obstacles: [],
    soft: [],
    budget: nameBudget(1 / zoom, width, height),
    named: new Int8Array(n),
    awayX: new Float32Array(n),
    awayY: new Float32Array(n),
    frozen: false,
    ring: -1,
    ringReach: 0,
    elapsed,
    instant: false
  };
}

/** Draws the same frame until nothing fades any more; the frames it took. */
function settle(names: Names, frame: NameFrame): number {
  for (let k = 1; k <= 400; k += 1) if (!names.update(frame)) return k;
  return Infinity;
}

function expectApart(names: Names) {
  const drawn = names.shown();
  for (let i = 0; i < drawn.length; i += 1)
    for (let j = i + 1; j < drawn.length; j += 1)
      expect(boxesOverlap(drawn[i]!.box, drawn[j]!.box)).toBe(false);
}

describe("the living graph's names over a zoom", () => {
  it("never draws two names over each other in any frame of a zoom sweep, in and out", () => {
    const { data, world } = library();
    const names = new Names(buildModel(data), data, "Sem nome");
    const zooms: number[] = [];
    for (let k = 0; k <= 90; k += 1) zooms.push(0.4 * Math.pow(16, k / 90));
    for (let k = 90; k >= 0; k -= 1) zooms.push(0.4 * Math.pow(16, k / 90));
    let most = 0;
    for (const zoom of zooms) {
      names.update(frameAt(data, world, zoom));
      expectApart(names);
      most = Math.max(most, names.shown().filter((d) => d.kind === LabelKind.Note).length);
    }
    expect(most).toBeGreaterThan(10);
  });

  it("brings every name to rest whole or gone: no name stays at a partial alpha", () => {
    const { data, world } = library();
    const names = new Names(buildModel(data), data, "Sem nome");
    for (const zoom of [0.5, 1, 1.6, 2.2, 2.8]) {
      // Arrive by a quick zoom, then hold still longer than a fade.
      for (let k = 0; k < 10; k += 1) names.update(frameAt(data, world, zoom * (0.8 + k * 0.02)));
      // A name leaving frees room another then fades into: at most a few fades in a row.
      expect(settle(names, frameAt(data, world, zoom))).toBeLessThan((4 * config.labels.fade) / 16);
      expect(names.shown().length).toBeGreaterThan(0);
      for (const drawn of names.shown()) expect(drawn.alpha).toBe(1);
      expectApart(names);
    }
  });

  it("keeps the same names while the zoom only trembles (hysteresis)", () => {
    const { data, world } = library();
    const names = new Names(buildModel(data), data, "Sem nome");
    settle(names, frameAt(data, world, 2.4));
    const keys = names
      .shown()
      .map((d) => d.key)
      .sort((a, b) => a - b);
    for (let k = 0; k < 60; k += 1) {
      names.update(frameAt(data, world, 2.4 * (1 + 0.005 * Math.sin(k))));
      expectApart(names);
    }
    settle(names, frameAt(data, world, 2.4));
    // A name may give way only where the trembling pushed another onto it: almost all stay.
    const after = new Set(names.shown().map((d) => d.key));
    const kept = keys.filter((key) => after.has(key)).length;
    expect(kept / keys.length).toBeGreaterThanOrEqual(0.9);
    expect(Math.abs(after.size - keys.length)).toBeLessThanOrEqual(2);
  });

  it("names only the ramos and the chosen note at the display's 0 (no topic, no hub, no neighbour)", () => {
    const { data, world } = library();
    const names = new Names(buildModel(data), data, "Sem nome");
    const frame = frameAt(data, world, 1.6);
    frame.level = 0;
    // The chosen note: one well inside the frame; a neighbour and a spotlight's note beside it.
    const inside = [...frame.x.keys()].filter(
      (i) => frame.x[i]! > 200 && frame.x[i]! < 1000 && frame.y[i]! > 150 && frame.y[i]! < 650
    );
    const [chosen, neighbour, lit] = inside as [number, number, number];
    frame.forced[chosen] = 2;
    frame.forced[neighbour] = 1;
    frame.named[lit] = 1;
    settle(names, frame);
    const shown = names.shown();
    expect(shown.some((d) => d.kind === LabelKind.Area)).toBe(true);
    expect(shown.filter((d) => d.kind === LabelKind.Cluster)).toHaveLength(0);
    expect(shown.filter((d) => d.kind === LabelKind.Note).map((d) => d.key)).toEqual([chosen]);
    // At 1 the same frame names topics and notes too.
    frame.level = 1;
    settle(names, frame);
    expect(names.shown().filter((d) => d.kind === LabelKind.Note).length).toBeGreaterThan(1);
  });

  it("keeps a receded ramo's name (quieter) and drops the name of a ramo with nothing drawn", () => {
    const { data, world } = library();
    const names = new Names(buildModel(data), data, "Sem nome");
    const frame = frameAt(data, world, 1);
    frame.areaStrength.set([1, config.emphasis.selection.flat, 0]);
    settle(names, frame);
    const areas = names
      .shown()
      .filter((d) => d.kind === LabelKind.Area)
      .map((d) => d.key - data.nodes.length - data.clusters.length)
      .sort();
    expect(areas).toEqual([0, 1]);
  });

  describe("names every ramo of the plane at the overview", () => {
    const labels = [
      "Memória e aprendizagem",
      "Linguagem e escrita",
      "História da ciência",
      "Fermentação e cozinha",
      "Nutrição e metabolismo",
      "Cidades e mobilidade",
      "Ecologia e clima",
      "Filosofia da mente",
      "Música e ritmo",
      "Economia política",
      "Artes visuais",
      "Tecnologia",
      "Psicologia do desenvolvimento"
    ];
    /** `ramos` ramos of uneven sizes packed as the plane's seeds pack them, fitted to the frame. */
    function overview(ramos: number, width: number, height: number) {
      let state = ramos * 31 + width;
      const random = () => (state = (state * 1664525 + 1013904223) >>> 0) / 4294967296;
      const sizes = Array.from({ length: ramos }, (_, k) => Math.round(70 / (1 + k * 0.35)));
      const data: LivingData = {
        key: `ramos-${ramos}`,
        areas: sizes.map((_, k) => ({ id: `a${k}`, label: labels[k]!, hue: k % 6 })),
        clusters: sizes.map((size, k) => ({ id: `c${k}`, label: `T${k}`, area: k, size })),
        nodes: sizes.flatMap((size, k) =>
          Array.from({ length: size }, (_, j) => ({
            id: `n${k}-${j}`,
            label: `Nota ${j}`,
            cluster: k,
            degree: 1 + (j % 5)
          }))
        ),
        edges: []
      };
      // Ramo centres on a cumulative-mass spiral; each ramo's notes on a disc round its centre.
      const world: number[] = [];
      let before = 0;
      sizes.forEach((size, k) => {
        const reach = Math.sqrt(before + size / 2) * 2.1;
        const angle = k * 2.39996;
        before += size;
        for (let j = 0; j < size; j += 1) {
          const r = Math.sqrt((j + 0.5) / size) * Math.sqrt(size) * 0.95;
          const turn = j * 2.39996 + random();
          world.push(
            Math.cos(angle) * reach + Math.cos(turn) * r,
            Math.sin(angle) * reach + Math.sin(turn) * r
          );
        }
      });
      const n = data.nodes.length;
      let x0 = Infinity;
      let x1 = -Infinity;
      let y0 = Infinity;
      let y1 = -Infinity;
      for (let i = 0; i < n; i += 1) {
        x0 = Math.min(x0, world[2 * i]!);
        x1 = Math.max(x1, world[2 * i]!);
        y0 = Math.min(y0, world[2 * i + 1]!);
        y1 = Math.max(y1, world[2 * i + 1]!);
      }
      const zoom = Math.min((width - 140) / (x1 - x0), (height - 60) / (y1 - y0));
      const x = Float32Array.from(
        { length: n },
        (_, i) => width / 2 + (world[2 * i]! - (x0 + x1) / 2) * zoom
      );
      const y = Float32Array.from(
        { length: n },
        (_, i) => height / 2 + (world[2 * i + 1]! - (y0 + y1) / 2) * zoom
      );
      const middle = (k: number) => {
        const members = [...Array(n).keys()].filter((i) => data.nodes[i]!.cluster === k);
        const cx = members.reduce((sum, i) => sum + x[i]!, 0) / members.length;
        const cy = members.reduce((sum, i) => sum + y[i]!, 0) / members.length;
        const rms = Math.sqrt(
          members.reduce((sum, i) => sum + (x[i]! - cx) ** 2 + (y[i]! - cy) ** 2, 0) /
            members.length
        );
        return [cx, cy, rms] as const;
      };
      const groups = sizes.map((_, k) => middle(k));
      const frame: NameFrame = {
        ...frameAt(library().data, library().world, 1),
        width,
        height,
        x,
        y,
        radius: new Float32Array(n).fill(3),
        live: new Uint8Array(n).fill(1),
        spacing: new Float32Array(n).fill(12),
        far: new Float32Array(n),
        strength: new Float32Array(n).fill(1),
        scale: new Float32Array(n).fill(1),
        forced: new Uint8Array(n),
        named: new Int8Array(n),
        awayX: new Float32Array(n),
        awayY: new Float32Array(n),
        clusterX: new Float32Array(ramos).fill(NaN),
        clusterY: new Float32Array(ramos),
        clusterRadius: new Float32Array(ramos),
        areaX: Float32Array.from(groups, (g) => g[0]),
        areaY: Float32Array.from(groups, (g) => g[1]),
        areaRadius: Float32Array.from(groups, (g) => g[2]),
        areaStrength: new Float32Array(ramos).fill(1),
        areaFar: new Float32Array(ramos),
        budget: nameBudget(1, width, height),
        globe: 0
      };
      return { data, frame };
    }

    it.each(
      [6, 9, 13].flatMap(
        (ramos) =>
          [
            [ramos, 1440, 900],
            [ramos, 1000, 560],
            [ramos, 800, 1000]
          ] as const
      )
    )(
      "%i ramos in %ix%i: each named inside the frame, no two names over each other (plates printed)",
      (ramos, width, height) => {
        const { data, frame } = overview(ramos, width, height);
        const names = new Names(buildModel(data), data, "Sem nome");
        settle(names, frame);
        const areas = names.shown().filter((d) => d.kind === LabelKind.Area);
        const plated = areas.filter((d) => d.plate).length;
        console.info(
          `living names ${ramos} ramos ${width}x${height}: ${areas.length} named, ${plated} on a plate`
        );
        expect(areas.map((d) => d.area).sort((a, b) => a - b)).toEqual([...Array(ramos).keys()]);
        for (const { box } of areas) {
          expect(box.x0).toBeGreaterThanOrEqual(0);
          expect(box.y0).toBeGreaterThanOrEqual(0);
          expect(box.x1).toBeLessThanOrEqual(width);
          expect(box.y1).toBeLessThanOrEqual(height);
        }
        expectApart(names);
        // Off the dots wherever a clean place is near: most ramos need no plate.
        expect(plated).toBeLessThanOrEqual(Math.ceil(ramos / 3));
      }
    );
  });

  it("leaves the back ramos' names to the front ones in the globe, with many ramos", () => {
    const areas = Array.from({ length: config.labels.areaBackFrom }, (_, k) => k);
    const data: LivingData = {
      key: "globe",
      areas: areas.map((k) => ({ id: `a${k}`, label: `Ramo ${k}`, hue: k })),
      clusters: areas.map((k) => ({ id: `c${k}`, label: `T${k}`, area: k, size: 1 })),
      nodes: areas.map((k) => ({ id: `n${k}`, label: `N${k}`, cluster: k, degree: 1 })),
      edges: []
    };
    const names = new Names(buildModel(data), data, "Sem nome");
    const count = areas.length;
    const frame: NameFrame = {
      ...frameAt(library().data, library().world, 1),
      x: new Float32Array(count),
      y: new Float32Array(count),
      radius: new Float32Array(count),
      live: new Uint8Array(count),
      spacing: new Float32Array(count),
      far: new Float32Array(count),
      strength: new Float32Array(count),
      scale: new Float32Array(count).fill(1),
      forced: new Uint8Array(count),
      named: new Int8Array(count),
      awayX: new Float32Array(count),
      awayY: new Float32Array(count),
      clusterX: new Float32Array(count).fill(NaN),
      clusterY: new Float32Array(count),
      clusterRadius: new Float32Array(count),
      areaX: Float32Array.from(areas, (k) => 100 + k * 150),
      areaY: new Float32Array(count).fill(400),
      areaRadius: new Float32Array(count).fill(40),
      areaStrength: new Float32Array(count).fill(1),
      // Half at the front, half at the back of the ball.
      areaFar: Float32Array.from(areas, (k) => (k % 2 === 0 ? 0.1 : 0.9)),
      globe: 1
    };
    settle(names, frame);
    const shown = names.shown().map((d) => d.key - count - count);
    expect(shown.length).toBeGreaterThan(0);
    expect(shown.every((a) => a % 2 === 0)).toBe(true);
    // On the plane every ramo is named.
    settle(names, { ...frame, globe: 0, areaFar: new Float32Array(count) });
    expect(names.shown().length).toBe(count);
  });
});
