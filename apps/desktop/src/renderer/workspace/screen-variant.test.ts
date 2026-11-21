import { afterEach, describe, expect, it } from "vitest";

import { screenVariant } from "./screen-variant";

const set = (value: unknown) => {
  (globalThis as { __screenVariant?: unknown }).__screenVariant = value;
};

describe("the fixture variant of a screen module", () => {
  afterEach(() => set(undefined));

  it("is none until the screens tool sets one, so a screen module keeps its own data", () => {
    expect(screenVariant("neighbours")).toBeNull();
    set(null);
    expect(screenVariant("neighbours")).toBeNull();
  });

  it("hands over the dataset the tool built, as often as it is asked", () => {
    set({
      name: "neighbours-40",
      family: "neighbours",
      locale: "pt-BR",
      language: "pt-BR",
      data: { total: 40 }
    });
    expect(screenVariant<{ total: number }>("neighbours")?.data.total).toBe(40);
    expect(screenVariant("neighbours")?.name).toBe("neighbours-40");
  });

  it("throws for another family's variant instead of rendering default data under its name", () => {
    set({ name: "topics-30", family: "topics", locale: "en", language: "en", data: {} });
    expect(() => screenVariant("neighbours")).toThrow(
      "reads the neighbours variants but the run asked for topics-30 (topics)"
    );
  });
});
