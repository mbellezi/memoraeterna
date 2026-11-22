import { describe, expect, it } from "vitest";
import { createTranslator, supportedLanguageCodes } from "@app/i18n";

import { relationStateLabel } from "../workspace/panels/source/source-parts";

// The relation tab of a source (D60): a row says the state a person needs to know and nothing of
// how sure the matcher was, never a band word and never a percentage.
const t = createTranslator("en");
const states = ["applied", "suggested", "kept", "withdrawn"] as const;

describe("the state a relation of a source shows", () => {
  it("says nothing for an applied relation", () => {
    expect(relationStateLabel({ state: "applied" }, t)).toBe("");
  });

  it("says suggested, kept or withdrawn for the others", () => {
    expect(relationStateLabel({ state: "suggested" }, t)).toBe("Suggested");
    expect(relationStateLabel({ state: "kept" }, t)).toBe("Kept");
    expect(relationStateLabel({ state: "withdrawn" }, t)).toBe("Withdrawn");
  });

  it("never says how sure the matcher was, in any language", () => {
    for (const code of supportedLanguageCodes) {
      const translate = createTranslator(code);
      for (const state of states) {
        const label = relationStateLabel({ state }, translate);
        expect(label, `${code} ${state}`).not.toMatch(/%/u);
        expect(label, `${code} ${state}`).not.toContain("notePage.");
        expect(label, `${code} ${state}`).not.toContain("[[missing");
        expect(label === "", `${code} ${state}`).toBe(state === "applied");
      }
    }
  });
});
