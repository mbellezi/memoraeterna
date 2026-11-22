import { describe, expect, it } from "vitest";
import { createTranslator, supportedLanguageCodes } from "@app/i18n";

import { withoutEsc } from "./esc-hint";

describe("a band's sentence in the full window (F4)", () => {
  it("drops the trailing key of a button and the sentence that names the key", () => {
    expect(withoutEsc("Back to Forgetting curve · Esc")).toBe("Back to Forgetting curve");
    expect(
      withoutEsc("The tree does not fit this width; we opened at Memory. Esc shows the whole tree.")
    ).toBe("The tree does not fit this width; we opened at Memory.");
    expect(withoutEsc("You are seeing Memory. Esc goes back to the whole tree.")).toBe(
      "You are seeing Memory."
    );
    expect(withoutEsc("No key in this one.")).toBe("No key in this one.");
  });

  it("leaves no Esc in any band of any locale, and something to read", () => {
    const keys = [
      "map.shape.band.back",
      "map.shape.band.hoistBusy",
      "map.shape.band.hoistHere",
      "map.shape.band.narrowBusy",
      "map.shape.band.narrowHere",
      "map.shape.zoom.text"
    ] as const;
    for (const code of supportedLanguageCodes) {
      const t = createTranslator(code, { missingKeyBehavior: "throw" });
      for (const key of keys) {
        const text = withoutEsc(
          t(key, { values: { count: "12", name: "Memória", parent: "a árvore" } })
        );
        expect(text, `${code} ${key}`).not.toMatch(/\bEsc\b/u);
        expect(text.length, `${code} ${key}`).toBeGreaterThan(5);
      }
    }
  });
});
