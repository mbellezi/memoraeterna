import { describe, expect, it } from "vitest";

import { livingSceneConfig as config } from "./scene-config";

// The look and feel were judged on captures at these numbers: a change here is a design change.
describe("the living graph's scene configuration (F7, look)", () => {
  it("pins the camera and its motion", () => {
    expect(config.camera).toMatchObject({
      fov: 34,
      fitMargin: 1.05,
      flyDuration: 820,
      fitDuration: 640,
      zoomStepDuration: 260,
      modeDuration: 1100,
      polarMargin: 0.12,
      globePolar: 1.28,
      idleDelay: 10000
    });
    expect(config.follow).toEqual({ tau: 70, grabbedTau: 22, morphTau: 140, epsilon: 0.02 });
  });

  it("pins emphasis: a choice recedes the rest further than a hover, and keeps it perceivable", () => {
    expect(config.emphasis.duration).toBe(200);
    expect(config.emphasis.selection).toEqual({ flat: 0.22, globe: 0.28 });
    expect(config.emphasis.depth2).toEqual({ note: 0.55, relation: 0.3 });
    expect(config.emphasis.hover).toEqual({ note: 0.45, relation: 0.22, area: 0.5 });
    expect(config.emphasis.selection.globe).toBeLessThan(config.emphasis.hover.note);
    expect(config.emphasis.depth2.note).toBeGreaterThan(config.emphasis.selection.globe);
    expect(config.emphasis.arrival).toBeGreaterThanOrEqual(350);
    expect(config.emphasis.arrival).toBeLessThanOrEqual(450);
  });

  it("pins the marks' sizes and the names' budget", () => {
    expect(config.notes).toMatchObject({
      base: 2,
      minRadius: 1.5,
      lightMinRadius: 2.5,
      maxRadius: 18,
      nearGrow: 1.6,
      farShrink: 0.6,
      farAlpha: 0.35,
      farDim: 0.3,
      insideShrink: 0.68,
      spotGrow: 1.25,
      dofAlpha: 0.4
    });
    expect(config.relations).toMatchObject({
      width: 1.1,
      alphaMax: 0.55,
      inkKnee: 0.35,
      hotWidth: 2.2,
      crossShare: 0.5,
      farShare: 0.33,
      crossK: 1.8,
      crossMin: 0.045,
      crossMax: 0.15,
      bow: 0.12,
      bowMax: 70
    });
    expect(config.budget).toMatchObject({ noteArea: 26000, farShare: 0.16, insideMax: 12 });
    expect(config.labels).toMatchObject({
      hysteresis: 1.8,
      fade: 200,
      candidates: 700
    });
    // A name is eligible or not, never half-drawn: entering takes more than staying (hysteresis).
    expect(config.labels).toMatchObject({ enter: 0.5, stay: 0.3, emphasisFloor: 0.35 });
    expect(config.labels.stay).toBeLessThan(config.labels.enter);
    expect(config.labels.fade).toBeLessThanOrEqual(250);
    // The fit, the ball and the area colours' variants.
    expect(config.camera).toMatchObject({
      flatShare: 0.985,
      flatReach: 0.02,
      flatPad: 0.85,
      ballShare: 0.95,
      aheadReach: 0.8
    });
    expect(config.areaColours).toMatchObject({
      hueTurn: 30,
      minContrast: 3,
      enough: 20,
      lightBand: [0.45, 0.55],
      lightChroma: [0.12, 0.2]
    });
    // The fit fills ≈ 95 % of the free area's limiting side at the margin, the framings 70 %.
    expect(1 / config.camera.fitMargin).toBeGreaterThanOrEqual(0.88);
    expect(config.camera).toMatchObject({ frameFill: 0.7, frameSpacing: 150, showTurnMs: 4000 });
    expect(config.camera.showTurn).toBeGreaterThanOrEqual((40 * Math.PI) / 180);
    expect(config.camera.showTurn).toBeLessThanOrEqual((60 * Math.PI) / 180);
    expect(config.relations.glyphMin).toBe(60);
    expect(config.labels).toMatchObject({ knotRoom: 40, edgeMax: 6, insideCell: [120, 40] });
    expect(config.bundles).toMatchObject({ width: [1, 4], alpha: [0.18, 0.25] });
    expect(config.picking).toEqual({ reach: 6, clickTravel: 4 });
    expect(config.sessionLayouts).toBe(8);
    // The fit keeps the corner controls' column free, and as much on the other side (centred).
    expect(config.camera.insets).toEqual({ top: 8, right: 52, bottom: 8, left: 52 });
  });

  it("pins the globe's clouds: a capped, hue-keeping glow that never washes to white", () => {
    expect(config.glow).toMatchObject({
      resolution: 0.25,
      clusterSigma: 0.62,
      areaSigma: 0.7,
      dark: 0.44,
      light: 0.3,
      farShare: 0.2,
      overlapFloor: 0.4,
      insideShare: 0.15,
      limb: 0.5
    });
    // The composite's alpha never reaches 1 (1 − e^(−k·a) < 1, × the gain), nor its colour white.
    expect(config.glow.dark).toBeLessThan(0.6);
    expect(config.glow.coreLift).toBeLessThanOrEqual(0.25);
    expect(config.glow.farShare).toBeLessThan(1);
    expect(config.emphasis.selectionLight.flat).toBeGreaterThan(config.emphasis.selection.flat);
  });
});
