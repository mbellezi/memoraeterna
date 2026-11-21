import { describe, expect, it } from "vitest";

import { moveEgoCursor } from "./keyboard-cursor";

describe("the keyboard cursor", () => {
  it("steps with the arrows, wraps around, and goes to the ends with Home and End", () => {
    expect(moveEgoCursor(5, null, "ArrowRight")).toBe(0);
    expect(moveEgoCursor(5, null, "ArrowLeft")).toBe(4);
    expect(moveEgoCursor(5, 4, "ArrowDown")).toBe(0);
    expect(moveEgoCursor(5, 0, "ArrowUp")).toBe(4);
    expect(moveEgoCursor(5, 2, "Home")).toBe(0);
    expect(moveEgoCursor(5, 2, "End")).toBe(4);
    expect(moveEgoCursor(5, 2, "a")).toBeNull();
    expect(moveEgoCursor(0, null, "ArrowRight")).toBeNull();
  });
});
