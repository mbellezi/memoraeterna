import { describe, expect, it } from "vitest";

import {
  describePlacement,
  journeysWindowKnob,
  journeysWindowMode,
  placementProblems,
  windowModeKnobs,
  type WindowPlacement
} from "./window-mode.js";

describe("journeysWindowMode", () => {
  it("is background when unset, blank or background", () => {
    expect(journeysWindowMode({})).toBe("background");
    expect(journeysWindowMode({ [journeysWindowKnob]: "" })).toBe("background");
    expect(journeysWindowMode({ [journeysWindowKnob]: " background " })).toBe("background");
  });

  it("is front for a person who watches", () => {
    expect(journeysWindowMode({ [journeysWindowKnob]: "front" })).toBe("front");
  });

  it.each(["1", "Front", "back", "top", "visible"])(
    "refuses %s with the allowed values",
    (value) => {
      expect(() => journeysWindowMode({ [journeysWindowKnob]: value })).toThrow(
        new RegExp(`MEMORA_JOURNEYS_WINDOW must be background .* or front .* it is "${value}"`, "u")
      );
    }
  );
});

describe("windowModeKnobs", () => {
  it("sets the app's background knob only in background mode; both stay inactive", () => {
    expect(windowModeKnobs("background")).toEqual({
      MEMORA_WINDOW_BACKGROUND: "1",
      MEMORA_DEV_BACKGROUND: "1"
    });
    expect(windowModeKnobs("front")).toEqual({ MEMORA_DEV_BACKGROUND: "1" });
  });
});

const placed: WindowPlacement = {
  bounds: { x: 0, y: 30, width: 1600, height: 1200 },
  workArea: { x: 0, y: 30 },
  visible: true,
  focused: false,
  levelChanged: true,
  dockVisible: false,
  pageHasFocus: true,
  visibility: "visible"
};

describe("describePlacement", () => {
  it("names bounds, level, focus, visibility and the Dock in one line", () => {
    expect(describePlacement("background", placed)).toBe(
      "window background: bounds 0,30 1600x1200 (work area origin 0,30), level normal-1, " +
        "focused false, visible true, dock hidden, page focus true, visibility visible"
    );
    expect(describePlacement("background", { ...placed, levelChanged: false })).toContain(
      "level normal (NOT lowered)"
    );
    expect(describePlacement("front", { ...placed, levelChanged: false })).toContain(
      "level normal,"
    );
  });
});

describe("placementProblems", () => {
  it("is empty for a background window in place, and for any front window", () => {
    expect(placementProblems("background", placed, "darwin")).toEqual([]);
    expect(placementProblems("front", { ...placed, focused: true }, "darwin")).toEqual([]);
  });

  it("names each way a background window gets in the owner's way", () => {
    expect(
      placementProblems(
        "background",
        {
          ...placed,
          bounds: { ...placed.bounds, x: 400, y: 200 },
          focused: true,
          levelChanged: false,
          dockVisible: true,
          visibility: "hidden"
        },
        "darwin"
      )
    ).toEqual([
      "not at the work area's top-left (400,200)",
      "the window took the focus",
      "not below normal windows",
      "the Dock shows the app",
      "the page is hidden"
    ]);
  });
});
