import { afterEach, describe, expect, it } from "vitest";

import { livingSceneConfig as config } from "./scene-config";
import { forgetLayouts, recallLayout, rememberLayout } from "./session";

afterEach(forgetLayouts);

describe("the session's settled layouts", () => {
  it("gives back a copy per library and mode, and nothing for another count", () => {
    const places = Float32Array.from([1, 2, 0, 3, 4, 0]);
    rememberLayout("lib", "flat", places);
    places[0] = 99;
    const recalled = recallLayout("lib", "flat", 2)!;
    expect(Array.from(recalled)).toEqual([1, 2, 0, 3, 4, 0]);
    recalled[1] = 42;
    expect(recallLayout("lib", "flat", 2)![1]).toBe(2);
    expect(recallLayout("lib", "globe", 2)).toBeNull();
    expect(recallLayout("lib", "flat", 3)).toBeNull();
  });

  it("lets the least recently used layout leave first", () => {
    const one = new Float32Array(3);
    for (let k = 0; k < config.sessionLayouts; k += 1) rememberLayout(`lib${k}`, "flat", one);
    recallLayout("lib0", "flat", 1);
    rememberLayout("newcomer", "flat", one);
    expect(recallLayout("lib0", "flat", 1)).not.toBeNull();
    expect(recallLayout("lib1", "flat", 1)).toBeNull();
  });
});
