// The DOM globals must exist before Radix loads: keep this import first.
import { createTestDom, type TestDom } from "../../../test-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTranslator } from "@app/i18n";

import { RowsBelowCue, type RowsBelow } from "./rows-below";

/**
 * The fold's cue (T242 S4): "+3 linhas abaixo", then, when any hidden row holds something to see,
 * every kind it hides counted in one sentence ("2 capítulos e 1 mantida sem número").
 */

const pt = createTranslator("pt-BR");
let dom: TestDom;

beforeEach(() => {
  dom = createTestDom();
});
afterEach(async () => {
  await dom.dispose();
});

const below = (count: number, notes: Record<string, number>): RowsBelow => ({
  count,
  notes,
  rest: 0,
  space: 0,
  reveal: () => undefined,
  show: () => undefined
});

async function cue(count: number, notes: Record<string, number>) {
  await dom.render(
    <RowsBelowCue
      t={pt}
      below={below(count, notes)}
      order={["saved", "failed", "kept"]}
      plainText={(n) => (n === 1 ? "1 capítulo" : `${n} capítulos`)}
      noteText={(note, n) =>
        note === "kept"
          ? `${n} mantida sem número`
          : note === "saved"
            ? `${n} ${n === 1 ? "salva" : "salvas"}`
            : note === "failed"
              ? `${n} não salva`
              : null
      }
    />
  );
  return dom.document.querySelector("[data-rows-below]")?.textContent ?? "";
}

describe("the fold's cue", () => {
  it("counts every kind it hides when one of them is a note (S4)", async () => {
    expect(await cue(3, { kept: 1 })).toBe("+3 linhas abaixo: 2 capítulos e 1 mantida sem número");
  });

  it("names a hidden failure in the resume, in the order given", async () => {
    expect(await cue(3, { failed: 1, saved: 2 })).toBe("+3 linhas abaixo: 2 salvas e 1 não salva");
    await dom.dispose();
    dom = createTestDom();
    expect(await cue(1, { failed: 1 })).toBe("+1 linha abaixo: 1 não salva");
  });

  it("names the plain kind too when nothing hidden carries a note (W6)", async () => {
    expect(await cue(3, {})).toBe("+3 linhas abaixo: 3 capítulos");
  });
});
