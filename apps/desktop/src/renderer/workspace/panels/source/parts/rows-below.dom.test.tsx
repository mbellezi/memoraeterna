// The DOM globals must exist before Radix loads: keep this import first.
import { createTestDom, type TestDom } from "../../../test-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useRef } from "react";
import { createTranslator } from "@app/i18n";

import { RowsBelowCue, useRowsBelow, type RowsBelow } from "./rows-below";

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

/**
 * T243: the cue counts only what the window really cuts. A row whose words are all in sight, with
 * only its bottom padding under the footer's edge, is not "below" (the 12-row paste at 960 x 900
 * read "+10 linhas abaixo" with the third row whole on screen).
 */
describe("the rows the footer hides", () => {
  function Probe() {
    const list = useRef<HTMLUListElement>(null);
    const footer = useRef<HTMLDivElement>(null);
    const measured = useRowsBelow(list, footer, "probe");
    return (
      <div>
        <ul ref={list}>
          <li data-box="0,100" />
          <li data-box="100,200" />
          {/* Its last line ends at 298; the 8 px under it pass the footer's edge (300). */}
          <li data-box="200,306" style={{ paddingBottom: "8px" }} />
          <li data-box="306,406" />
        </ul>
        <div ref={footer} data-box="300,400" data-count={measured.count} />
      </div>
    );
  }

  it("does not count a row whose padding alone is cut", async () => {
    const original = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function (this: Element) {
      const [top, bottom] = (this.getAttribute("data-box") ?? "0,0").split(",").map(Number);
      return {
        top,
        bottom,
        height: bottom! - top!,
        left: 0,
        right: 0,
        width: 0,
        x: 0,
        y: top
      } as DOMRect;
    };
    // linkedom computes no style: the probe's inline padding is the row's computed one.
    const view = window as unknown as { getComputedStyle: unknown };
    const computed = view.getComputedStyle;
    view.getComputedStyle = (node: Element) => ({
      paddingBottom: node.getAttribute("style")?.match(/padding-bottom:\s*([\d.]+px)/u)?.[1] ?? "",
      borderBottomWidth: "",
      overflow: "",
      overflowY: ""
    });
    try {
      await dom.render(<Probe />);
      expect(dom.document.querySelector("[data-count]")?.getAttribute("data-count")).toBe("1");
    } finally {
      Element.prototype.getBoundingClientRect = original;
      view.getComputedStyle = computed;
    }
  });
});
