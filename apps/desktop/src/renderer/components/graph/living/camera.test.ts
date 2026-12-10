import { describe, expect, it } from "vitest";

import {
  bodySphere,
  boundingSphere,
  cameraBasis,
  cameraPosition,
  CameraTween,
  fitFlat,
  flatPolar,
  interpolateCamera,
  orbitAbout,
  orbitBy,
  panBy,
  pixelsPerUnit,
  pointOnTargetPlane,
  robustBounds,
  robustSphere,
  shortestTurn,
  sphereAbout,
  sphereDistance,
  zoomAbout,
  type CameraState
} from "./camera";
import { livingSceneConfig as config } from "./scene-config";

const flat = (change: Partial<CameraState> = {}): CameraState => ({
  tx: 0,
  ty: 0,
  tz: 0,
  distance: 1000,
  azimuth: 0,
  polar: flatPolar,
  ...change
});

/** A world point projected by the camera's numbers (CSS px in a 1440 × 900 view). */
function project(
  state: CameraState,
  point: [number, number, number],
  fov = 34,
  width = 1440,
  height = 900
) {
  const { right, up, forward } = cameraBasis(state);
  const eye = cameraPosition(state);
  const d = [point[0] - eye[0], point[1] - eye[1], point[2] - eye[2]];
  const z = d[0]! * forward[0] + d[1]! * forward[1] + d[2]! * forward[2];
  const h = Math.tan((fov * Math.PI) / 360) * z;
  const x = (d[0]! * right[0] + d[1]! * right[1] + d[2]! * right[2]) / (h * (width / height));
  const y = (d[0]! * up[0] + d[1]! * up[1] + d[2]! * up[2]) / h;
  return { x: ((x + 1) / 2) * width, y: ((1 - y) / 2) * height };
}

describe("the living graph's camera", () => {
  it("looks straight down the z axis on the plane, with +y up", () => {
    const [x, y, z] = cameraPosition(flat());
    expect([x, y, z].map((v) => Math.round(v * 1e6) / 1e6)).toEqual([0, 0, 1000]);
    const { right, up } = cameraBasis(flat());
    expect(right[0]).toBeCloseTo(1);
    expect(up[1]).toBeCloseTo(1);
  });

  it("fits a box with the margin, by its width or its height", () => {
    const fov = config.camera.fov;
    const wide = fitFlat({ min: [-800, -100, 0], max: [800, 100, 0] }, 1.6, fov, 1);
    const ppu = pixelsPerUnit(wide.distance, 900, fov);
    expect(1600 * ppu).toBeCloseTo(1440, 0);
    const tall = fitFlat({ min: [-10, -300, 0], max: [10, 300, 0] }, 1.6, fov, 1.1);
    expect(600 * pixelsPerUnit(tall.distance, 900, fov)).toBeCloseTo(900 / 1.1, 0);
  });

  it("flies to a sphere from r / sin(fov/2) × margin, on the narrower side", () => {
    const fov = 34;
    expect(sphereDistance(100, 1.6, fov, 1.15)).toBeCloseTo(
      (100 / Math.sin((17 * Math.PI) / 180)) * 1.15
    );
    expect(sphereDistance(100, 0.5, fov, 1)).toBeGreaterThan(sphereDistance(100, 1.6, fov, 1));
    const sphere = boundingSphere(Float32Array.from([0, 0, 0, 10, 0, 0, 0, 20, 0]), [0, 1, 2]);
    expect(sphere.centre).toEqual([5, 10, 0]);
    expect(sphere.radius).toBeCloseTo(Math.hypot(5, 10));
    // In the globe the pivot lands on the chosen note, its neighbours around it.
    const about = sphereAbout(Float32Array.from([0, 0, 0, 10, 0, 0, 0, 20, 0]), 0, [0, 1, 2]);
    expect(about.centre).toEqual([0, 0, 0]);
    expect(about.radius).toBe(20);
  });

  it("zooms about the pointer: the point under it stays under it", () => {
    for (const state of [flat({ tx: 40, ty: -20 }), flat({ azimuth: 0.7, polar: 1.1, tz: 30 })]) {
      const pointer = { x: 1100, y: 250 };
      const about = pointOnTargetPlane(
        state,
        (pointer.x / 1440) * 2 - 1,
        1 - (pointer.y / 900) * 2,
        1.6,
        34
      );
      const before = project(state, about);
      expect(before.x).toBeCloseTo(pointer.x, 3);
      zoomAbout(state, 0.4, about);
      const after = project(state, about);
      expect(after.x).toBeCloseTo(pointer.x, 3);
      expect(after.y).toBeCloseTo(pointer.y, 3);
    }
  });

  it("pans so the picture follows the pointer", () => {
    const state = flat();
    const point: [number, number, number] = [50, 50, 0];
    const before = project(state, point);
    panBy(state, 30, -12, 900, 34);
    const after = project(state, point);
    expect(after.x - before.x).toBeCloseTo(30, 3);
    expect(after.y - before.y).toBeCloseTo(-12, 3);
  });

  it("orbits without crossing a pole", () => {
    const state = flat();
    orbitBy(state, 0, 100_000);
    expect(state.polar).toBeCloseTo(config.camera.polarMargin);
    orbitBy(state, 0, -100_000);
    expect(state.polar).toBeCloseTo(Math.PI - config.camera.polarMargin);
  });

  it("orbits rigidly about a pivot: the pivot stays on the same screen point, nothing swings", () => {
    const ball: [number, number, number] = [120, -40, 75];
    // The target left off the ball's centre (a zoom about the pointer, a pan), the eye outside.
    const state: CameraState = {
      tx: 300,
      ty: 10,
      tz: -60,
      distance: 2400,
      azimuth: 0.42,
      polar: 1.28
    };
    const at = project(state, ball);
    const eyeToPivot = Math.hypot(
      ...(cameraPosition(state).map((v, k) => v - ball[k]!) as [number, number, number])
    );
    const targetToPivot = Math.hypot(state.tx - ball[0], state.ty - ball[1], state.tz - ball[2]);
    for (let step = 0; step < 4; step += 1) {
      orbitAbout(state, Math.PI / 8, step % 2 === 0 ? 0.11 : -0.07, ball);
      const now = project(state, ball);
      expect(now.x).toBeCloseTo(at.x, 6);
      expect(now.y).toBeCloseTo(at.y, 6);
      // Rigid: the eye and the target keep their distances to the pivot.
      expect(
        Math.hypot(
          ...(cameraPosition(state).map((v, k) => v - ball[k]!) as [number, number, number])
        )
      ).toBeCloseTo(eyeToPivot, 6);
      expect(Math.hypot(state.tx - ball[0], state.ty - ball[1], state.tz - ball[2])).toBeCloseTo(
        targetToPivot,
        6
      );
    }
    expect(state.azimuth).toBeCloseTo(0.42 + Math.PI / 2);
    expect(state.polar).toBeCloseTo(1.28 + 0.08);
  });

  it("orbits about the target when the pivot is the target, and by pointer moves through orbitBy", () => {
    const plain = flat({ tx: 5, ty: 6, tz: 7, polar: 1.2 });
    orbitAbout(plain, 0.3, 0.1);
    expect([plain.tx, plain.ty, plain.tz]).toEqual([5, 6, 7]);
    expect(plain.azimuth).toBeCloseTo(0.3);
    expect(plain.polar).toBeCloseTo(1.3);
    const pivot: [number, number, number] = [0, 0, 0];
    const state = flat({ tx: 50, polar: 1.2 });
    const before = project(state, pivot);
    orbitBy(state, 40, -25, pivot);
    const after = project(state, pivot);
    expect(after.x).toBeCloseTo(before.x, 6);
    expect(after.y).toBeCloseTo(before.y, 6);
    expect(state.azimuth).toBeCloseTo(-40 * config.camera.orbitSpeed);
  });

  it("measures the ball and the plane's body robustly: stragglers neither move nor swell them", () => {
    const points: number[] = [];
    for (let k = 0; k < 400; k += 1) {
      const a = k * 2.399963;
      const r = 100 * Math.sqrt((k + 0.5) / 400);
      points.push(Math.cos(a) * r, Math.sin(a) * r, 0);
    }
    const body = points.length / 3;
    // Eight stragglers thrown far to one side.
    for (let k = 0; k < 8; k += 1) points.push(2000 + k, 0, 0);
    const positions = Float32Array.from(points);
    const all = Array.from({ length: positions.length / 3 }, (_, i) => i);
    const sphere = robustSphere(positions, all, 0.95);
    expect(sphere.radius).toBeGreaterThan(80);
    expect(sphere.radius).toBeLessThan(110);
    expect(Math.abs(sphere.centre[0])).toBeLessThan(50);
    const plain = robustSphere(positions, all.slice(0, body), 1);
    expect(plain.radius).toBeCloseTo(100, -1);
    const box = robustBounds(positions, all, 0.9, 0.25)!;
    expect(box.max[0]).toBeLessThan(140);
    expect(box.min[0]).toBeGreaterThan(-140);
    expect(box.max[1] - box.min[1]).toBeGreaterThan(160);
    expect(robustBounds(positions, [], 0.9, 0.25)).toBeNull();
    // A whole group at the edge is body, not a straggler: it stays inside.
    const groups: number[] = [];
    for (let g = 0; g < 5; g += 1)
      for (let k = 0; k < 100; k += 1) groups.push(g * 100 + (k % 10) * 3, (k / 10) * 3, 0);
    const grouped = Float32Array.from(groups);
    const every = Array.from({ length: 500 }, (_, i) => i);
    const wide = robustBounds(grouped, every, 0.9, 0.25)!;
    expect(wide.min[0]).toBe(0);
    expect(wide.max[0]).toBeCloseTo(427, 0);
  });

  it("eases between views the short way round, the distance by ratio, and lands exactly", () => {
    expect(shortestTurn(0.1, 2 * Math.PI - 0.1)).toBeCloseTo(-0.2);
    const out = flat();
    interpolateCamera(flat({ distance: 100 }), flat({ distance: 10_000 }), 0.5, out);
    expect(out.distance).toBeCloseTo(1000);
    const tween = new CameraTween(flat(), flat({ tx: 100, distance: 400 }), 800, 0);
    expect(tween.step(400, out)).toBe(false);
    expect(out.tx).toBeCloseTo(50);
    expect(tween.step(800, out)).toBe(true);
    expect(out.tx).toBe(100);
    expect(new CameraTween(flat(), flat({ tx: 9 }), 0, 0).step(0, out)).toBe(true);
  });

  it("pans 1:1: a point on the target's plane follows the pointer exactly, flat and turned", () => {
    for (const state of [
      { tx: 10, ty: -4, tz: 0, distance: 800, azimuth: 0, polar: flatPolar },
      { tx: 3, ty: 7, tz: -12, distance: 500, azimuth: 0.7, polar: 1.1 }
    ]) {
      const height = 900;
      const fov = config.camera.fov;
      const ppu = pixelsPerUnit(state.distance, height, fov);
      const before = { ...state };
      panBy(state, 120, -45, height, fov);
      const { right, up } = cameraBasis(before);
      const moved = [state.tx - before.tx, state.ty - before.ty, state.tz - before.tz];
      const along = (axis: number[]) => moved.reduce((sum, value, k) => sum + value * axis[k]!, 0);
      // The target moves against the pointer by the pointer's travel in layout units.
      expect(-along(right) * ppu).toBeCloseTo(120, 6);
      expect(along(up) * ppu).toBeCloseTo(-45, 6);
    }
  });

  it("hugs a lopsided body with its ball: the box's middle, not the centroid", () => {
    // A dense knot at one side and a sparse arm: the centroid sits in the knot.
    const points: number[] = [];
    for (let k = 0; k < 80; k += 1) points.push((k % 9) * 0.5, Math.floor(k / 9) * 0.5, 0);
    for (let k = 0; k < 20; k += 1) points.push(5 + k * 3, 2, 0);
    const positions = new Float32Array(points);
    const indices = Array.from({ length: 100 }, (_, i) => i);
    const hug = bodySphere(positions, indices, 1);
    const loose = robustSphere(positions, indices, 1);
    expect(hug.radius).toBeLessThan(loose.radius);
    expect(hug.centre[0]).toBeGreaterThan(loose.centre[0]);
  });
});
