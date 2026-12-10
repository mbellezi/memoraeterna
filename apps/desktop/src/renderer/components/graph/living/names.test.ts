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
});
