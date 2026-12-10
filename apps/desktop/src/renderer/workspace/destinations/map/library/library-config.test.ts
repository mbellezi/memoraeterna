import { describe, expect, it } from "vitest";

import { livingForcesSchema } from "../../../../components/graph/living/contract";
import { livingForceDefaults } from "../../../../components/graph/living/physics-config";
import {
  libraryConfig,
  libraryDisplayDefaults,
  libraryDisplaySliders,
  libraryForces
} from "./library-config";

describe("the whole-library views' typed configuration", () => {
  it("names the numbers the lens reads", () => {
    expect(libraryConfig.rereadDelayMs).toBe(1_000);
    expect(libraryConfig.forcesDebounceMs).toBeLessThanOrEqual(150);
    expect(libraryConfig.searchLimit).toBe(50);
    expect(libraryConfig.teachStorageKey).toMatch(/\.v\d+$/u);
    expect(libraryConfig.findPageRows).toBeLessThanOrEqual(200);
    expect(libraryConfig.recentDays).toEqual([7, 30]);
    expect(libraryConfig.areaRowsShown).toBe(6);
    expect(libraryConfig.bridgeSwatches).toBe(6);
    expect(libraryConfig.teachSteps).toBe(2);
    expect(libraryConfig.zoomStep).toBeGreaterThan(1);
    expect(libraryConfig.revealAirPx).toBeGreaterThan(0);
    expect(libraryConfig.pinsPerModeMax).toBeGreaterThanOrEqual(5_000);
    expect(libraryConfig.scopeStorageKey).toBe("memora.map.graph.scope");
  });

  it("offers four sliders inside the forces' own ranges, each default on its scale", () => {
    expect(libraryForces).toEqual(["repulsion", "linkDistance", "linkStrength", "gravity"]);
    const shape = livingForcesSchema.shape;
    for (const force of libraryForces) {
      const range = libraryConfig.sliders[force];
      expect(range.min).toBeLessThan(range.max);
      expect(range.step).toBeGreaterThan(0);
      expect(shape[force].safeParse(range.min).success).toBe(true);
      expect(shape[force].safeParse(range.max).success).toBe(true);
      for (const mode of ["flat", "globe"] as const) {
        const value = livingForceDefaults[mode][force];
        expect(value).toBeGreaterThanOrEqual(range.min);
        expect(value).toBeLessThanOrEqual(range.max);
      }
    }
  });
});

describe("the display group's defaults", () => {
  it("draws the picture as the owner chose (2026-12-10) and keeps each slider's default inside its range", () => {
    expect(libraryDisplayDefaults).toEqual({
      names: 1,
      noteSize: 0.7,
      relationStrength: 2,
      arrows: true
    });
    expect(libraryConfig.displayStorageKey).toMatch(/\.display\.v\d+$/u);
    for (const [name, range] of Object.entries(libraryDisplaySliders)) {
      const value = libraryDisplayDefaults[name as keyof typeof libraryDisplaySliders];
      expect(value).toBeGreaterThanOrEqual(range.min);
      expect(value).toBeLessThanOrEqual(range.max);
    }
    // The scene's own bounds (`LivingDisplay`): names 0-2, size 0.5-2, strength 0.3-2.5.
    expect(libraryDisplaySliders.names).toMatchObject({ min: 0, max: 2 });
    expect(libraryDisplaySliders.noteSize).toMatchObject({ min: 0.5, max: 2 });
    expect(libraryDisplaySliders.relationStrength).toMatchObject({ min: 0.3, max: 2.5 });
  });
});
