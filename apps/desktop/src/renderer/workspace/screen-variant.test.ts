import { afterEach, describe, expect, it } from "vitest";

import { anyScreenVariant, screenVariant } from "./screen-variant";

type Globals = { __screenVariant?: unknown; __screenVariantRead?: unknown };
const set = (value: unknown) => {
  (globalThis as Globals).__screenVariant = value;
};
const reads: [string, string][] = [];
const listen = () => {
  reads.length = 0;
  (globalThis as Globals).__screenVariantRead = (family: string, name: string) =>
    reads.push([family, name]);
};

describe("the fixture variant of a screen module", () => {
  afterEach(() => {
    set(undefined);
    (globalThis as Globals).__screenVariantRead = undefined;
  });

  it("is none until the screens tool sets one, so a screen module keeps its own data", () => {
    expect(screenVariant("neighbours")).toBeNull();
    set(null);
    expect(screenVariant("neighbours")).toBeNull();
    expect(anyScreenVariant()).toBeNull();
  });

  it("hands over the dataset the tool built, as often as it is asked, and reports each read", () => {
    listen();
    set({
      name: "neighbours-40",
      family: "neighbours",
      locale: "pt-BR",
      language: "pt-BR",
      data: { total: 40 }
    });
    expect(screenVariant<{ total: number }>("neighbours")?.data.total).toBe(40);
    expect(screenVariant("neighbours")?.name).toBe("neighbours-40");
    expect(reads).toEqual([
      ["neighbours", "neighbours-40"],
      ["neighbours", "neighbours-40"]
    ]);
  });

  it("throws for another family's variant instead of rendering default data under its name, and still reports the read", () => {
    listen();
    set({ name: "topics-30", family: "topics", locale: "en", language: "en", data: {} });
    expect(() => screenVariant("neighbours")).toThrow(
      "reads the neighbours variants but the run asked for topics-30 (topics)"
    );
    expect(reads).toEqual([["neighbours", "topics-30"]]);
  });

  it("lets tooling read any family and reports that as the wildcard", () => {
    listen();
    set({ name: "diff-6", family: "diff", locale: "en", language: "en", data: {} });
    expect(anyScreenVariant()?.name).toBe("diff-6");
    expect(reads).toEqual([["*", "diff-6"]]);
  });

  it("reading the raw global reports nothing: only the helper counts as a read", () => {
    listen();
    set({ name: "diff-6", family: "diff", locale: "en", language: "en", data: {} });
    void (globalThis as Globals).__screenVariant;
    expect(reads).toEqual([]);
  });
});
