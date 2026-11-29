import { describe, expect, it } from "vitest";

import { layoutConfig, tierFor } from "./layout-config";
import {
  drawnWidths as drawnWidthsOf,
  readChosenWidths,
  sideMaximum,
  sideWidth,
  sideWidthsStorageKey,
  writeChosenWidths,
  type ChosenWidths
} from "./side-widths";

const room = (viewport: number, context = true) => ({
  viewport,
  tier: tierFor(viewport),
  shown: { navigator: true, context }
});
const none: ChosenWidths = { navigator: null, context: null };

describe("the widths the person drags the sides to (F7 finding 11)", () => {
  it("keeps the tier's widths with no choice, and never goes under them", () => {
    const at = room(1440);
    expect(sideWidth("navigator", none, at)).toBe(272);
    expect(sideWidth("context", none, at)).toBe(320);
    expect(sideWidth("navigator", { navigator: 100, context: null }, at)).toBe(272);
    expect(sideWidth("navigator", { navigator: 400, context: null }, at)).toBe(400);
  });

  it("leaves the stack its floor between the two sides: the context panel gives room back first", () => {
    const at = room(1440);
    const free = 1440 - at.tier.railW - layoutConfig.topMin;
    expect(sideMaximum("navigator", none, at)).toBe(free - 320);
    // Both chosen wider than the window holds: the navigator keeps its choice while the context panel
    // can give, and the stack keeps its floor.
    const both = drawnWidthsOf({ navigator: 400, context: 900 }, at);
    expect(both).toEqual({ navigator: 400, context: free - 400 });
    const tooWide = drawnWidthsOf({ navigator: 2000, context: 2000 }, at);
    expect(tooWide).toEqual({ navigator: free - 320, context: 320 });
    expect(tooWide.navigator + tooWide.context).toBe(free);
  });

  it("gives the navigator the context panel's room when that panel is not docked", () => {
    const docked = sideMaximum("navigator", none, room(1440, true));
    const strip = sideMaximum("navigator", none, room(1440, false));
    expect(strip - docked).toBe(320);
  });

  it("narrows with the window without forgetting the choice", () => {
    const chosen = { navigator: 500, context: null };
    expect(sideWidth("navigator", chosen, room(1000))).toBe(
      Math.max(224, 1000 - 64 - 304 - layoutConfig.topMin)
    );
    expect(sideWidth("navigator", chosen, room(1600))).toBe(500);
  });

  it("is kept on this device, and anything malformed there is no choice", () => {
    const kept = new Map<string, string>();
    const storage = {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => void kept.set(key, value)
    };
    writeChosenWidths(storage, { navigator: 360, context: null });
    expect(readChosenWidths(storage)).toEqual({ navigator: 360, context: null });
    kept.set(sideWidthsStorageKey, "{not json");
    expect(readChosenWidths(storage)).toEqual(none);
    kept.set(sideWidthsStorageKey, JSON.stringify({ navigator: -3, context: "wide" }));
    expect(readChosenWidths(storage)).toEqual(none);
    expect(readChosenWidths(null)).toEqual(none);
  });
});
