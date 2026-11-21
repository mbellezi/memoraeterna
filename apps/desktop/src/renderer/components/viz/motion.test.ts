import { describe, expect, it } from "vitest";

import { prefersReducedMotion, vizDuration, vizEase, vizMotion, vizTransition } from "./motion";

describe("chart motion (design §4.4)", () => {
  it("moves for 160 ms ease-out, and not at all under reduced motion (A6)", () => {
    expect(vizMotion.durationMs).toBe(160);
    expect(vizDuration(false)).toBe(160);
    expect(vizDuration(true)).toBe(0);
    expect(vizTransition(["transform", "opacity"], false)).toBe(
      "transform 160ms var(--ease-out), opacity 160ms var(--ease-out)"
    );
    expect(vizTransition(["transform"], true)).toBe("none");
    expect(vizTransition([], false)).toBe("none");
  });

  it("eases out: from 0 to 1, monotone, well ahead of linear by the middle", () => {
    expect(vizEase(0)).toBe(0);
    expect(vizEase(1)).toBe(1);
    let last = 0;
    for (let step = 1; step < 20; step += 1) {
      const value = vizEase(step / 20);
      expect(value).toBeGreaterThanOrEqual(last);
      last = value;
    }
    expect(vizEase(0.5)).toBeGreaterThan(0.75);
  });

  it("reads no window where there is none", () => {
    expect(prefersReducedMotion()).toBe(false);
  });
});
