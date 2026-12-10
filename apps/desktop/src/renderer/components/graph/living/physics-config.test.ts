import { describe, expect, it } from "vitest";
import { livingForcesSchema } from "./contract";
import { livingForceDefaults, livingPhysicsConfig } from "./physics-config";

describe("the living graph's typed configuration (F7, feel)", () => {
  it("starts both modes inside the sliders' ranges; the globe is a filled ball, no shell pull", () => {
    expect(livingForcesSchema.parse(livingForceDefaults.flat)).toEqual(livingForceDefaults.flat);
    expect(livingForcesSchema.parse(livingForceDefaults.globe)).toEqual(livingForceDefaults.globe);
    expect(livingForceDefaults.flat).toMatchObject({
      repulsion: 40,
      linkDistance: 30,
      linkStrength: 0.8,
      gravity: 0.03,
      cluster: 0.5,
      shell: 0,
      collide: 5,
      anchor: 0,
      damping: 0.25
    });
    expect(livingForceDefaults.globe).toMatchObject({
      repulsion: 40,
      linkDistance: 30,
      linkStrength: 0.8,
      gravity: 0.05,
      cluster: 0.6,
      shell: 0,
      collide: 5,
      anchor: 0,
      damping: 0.25
    });
  });

  it("names the heat, the clock and the opening's caps", () => {
    const { heat, headStart, settled } = livingPhysicsConfig;
    expect(livingPhysicsConfig.tickMs).toBe(16);
    expect(heat).toMatchObject({
      start: 0.5,
      held: 0.08,
      afterglow: 25,
      decay: 0.022,
      releaseDecay: 0.045,
      floor: 0.004
    });
    // After a drag the afterglow and the cooling end within the swing's budget (3.5 s).
    const cooling = Math.log(heat.floor / heat.held) / Math.log(1 - heat.releaseDecay);
    expect(((heat.afterglow + cooling) * livingPhysicsConfig.tickMs) / 1000).toBeLessThan(2.5);
    // From the opening's heat to the floor in under 6 s of ticks.
    const ticks = Math.log(heat.floor / heat.start) / Math.log(1 - heat.decay);
    expect((ticks * livingPhysicsConfig.tickMs) / 1000).toBeLessThan(6);
    expect(headStart.budgetMs).toBeLessThanOrEqual(400);
    expect(headStart.sliceMs).toBeLessThan(headStart.budgetMs);
    expect(settled.maxTicks).toBeGreaterThan(ticks);
    expect(livingPhysicsConfig.manyBody.theta).toBeGreaterThanOrEqual(0.9);
    expect(livingPhysicsConfig.manyBody.theta).toBeLessThanOrEqual(1.1);
    expect(Number.isFinite(livingPhysicsConfig.manyBody.distanceMaxLinks)).toBe(true);
  });

  it("makes the hand a stiff spring, slightly under-damped, that trails the pointer by little", () => {
    const { stiffness: k, retain: a } = livingPhysicsConfig.grab;
    expect({ k, a }).toEqual({ k: 0.55, a: 0.5 });
    // x' = x + a(v + k(T - x)), v' = a(v + k(T - x)): complex eigenvalues are a swing.
    const trace = 1 - a * k + a;
    const det = a;
    expect(trace * trace - 4 * det).toBeLessThan(0);
    const angle = Math.acos(trace / (2 * Math.sqrt(det)));
    const overshoot = Math.sqrt(det) ** (Math.PI / angle);
    expect(overshoot).toBeGreaterThan(0.01);
    expect(overshoot).toBeLessThan(0.2);
    // Steady drag at u units a tick leaves it u(1 - a) / (a k) behind.
    expect((200 / 30) * ((1 - a) / (a * k))).toBeLessThan(13);
  });

  it("clamps a throw, lands a dropped note on its point with a small overshoot, and pins a glide only once it is still", () => {
    expect(livingPhysicsConfig.release).toEqual({
      throwMax: 14,
      glide: 2,
      landNear: 0.25,
      landTicks: 60,
      landing: { stiffness: 0.55, retain: 0.45 },
      restSpeed: 0.05,
      restTicks: 6,
      maxTicks: 240
    });
    // The landing spring is under-damped (a swing), a little more damped than the hand's.
    const { stiffness: k, retain: a } = livingPhysicsConfig.release.landing;
    const trace = 1 - a * k + a;
    expect(trace * trace - 4 * a).toBeLessThan(0);
    const overshoot = Math.sqrt(a) ** (Math.PI / Math.acos(trace / (2 * Math.sqrt(a))));
    expect(overshoot).toBeGreaterThan(0.02);
    expect(overshoot).toBeLessThan(0.2);
    expect(livingPhysicsConfig.collide.maxCount).toBe(6000);
    expect(livingPhysicsConfig.framePool).toBeGreaterThanOrEqual(2);
  });

  it("pins the hand's local heat and the elastic net's held softness", () => {
    expect(livingPhysicsConfig.hand).toEqual({
      linkBoost: 3,
      damping: 0.08,
      swingDamping: 0.15,
      settleDamping: 0.5,
      reach: 3,
      room: 3
    });
    expect(livingPhysicsConfig.elastic).toEqual({
      heldAnchorShare: 0.25,
      heldReach: 2,
      restAnchorShare: 5,
      heldLinkBoost: 4,
      easeInTicks: 8,
      easeOutTicks: 26
    });
    // The anchors return within 300–500 ms of the landing.
    const easeOut = (livingPhysicsConfig.elastic.easeOutTicks * livingPhysicsConfig.tickMs) / 1000;
    expect(easeOut).toBeGreaterThanOrEqual(0.3);
    expect(easeOut).toBeLessThanOrEqual(0.5);
  });

  it("pins the forces' scales and the seeds' proportions", () => {
    expect(livingPhysicsConfig).toMatchObject({
      coldTicks: 120,
      manyBody: { theta: 1, distanceMin: 1, distanceMaxLinks: 5, fadeStart: 0.4 },
      link: {
        maxStrength: 1,
        membership: { sameCluster: 1, sameArea: 0.4, otherArea: 0.08 },
        restSpread: [0.7, 1.4]
      },
      charge: { degree: 0.25, spread: 0.3 },
      cluster: {
        scale: 0.1,
        areaShare: 0.7,
        spread: [0.6, 1.5],
        lone: 2.5,
        falloff: 0.5,
        reach: 4
      },
      areas: { strength: 0.6, reach: 1.3, spreadShare: 1.3 },
      topics: { strength: 0.4, reach: 1.1, spreadShare: 1.2 },
      shellScale: 0.08,
      anchorScale: 0.1,
      collide: { strength: 0.7 },
      headStart: { budgetMs: 400, sliceMs: 32, maxTicks: 90 },
      settled: { maxTicks: 900, budgetMs: 6000 },
      seeds: {
        spacing: 0.5,
        ballJitter: 0.5,
        clusterGap: 1,
        areaGap: 1.15,
        jitter: 0.9,
        orphanRing: 1.2,
        shellRadius: 0.55
      }
    });
  });

  it("pins the globe's ball: one evenly filled ball of packed ramos, stable under the hottest reheat", () => {
    const { globe } = livingPhysicsConfig;
    expect(globe).toEqual({
      radius: 1.05,
      fill: 2,
      slice: 2.5,
      slices: 4,
      sliceNotes: 1500,
      cells: { strength: 2.5, margin: 0.55, power: 1 },
      hold: { reach: 1, core: 0.15 },
      areaGravity: 0.3,
      sizeWeight: 0.5,
      repulsionReach: 3,
      layer: 0.12
    });
    expect(livingPhysicsConfig.centring).toBe(0.1);
    // A note's room in the ball: (R / ∛n × ∛(4π/3))³ = (1.7 link distances)³, comfortable.
    const side = globe.radius * Math.cbrt((4 * Math.PI) / 3);
    expect(side).toBeGreaterThan(1.5);
    expect(side).toBeLessThan(2);
    // Each shaping force alone is a spring of gain strength × heat a tick; d3's step (v += F, v ×=
    // 1 - d, x += v) keeps such a spring stable for gains under 2(2 - d) / (1 - d). At the hottest
    // heat (a reheat) each stays under half of it, so together they never ring up.
    const d = 0.25;
    const bound = (2 * (2 - d)) / (1 - d);
    for (const gain of [globe.fill, globe.slice, globe.cells.strength])
      expect(gain * livingPhysicsConfig.heat.reheat).toBeLessThan(bound / 2);
  });
});
