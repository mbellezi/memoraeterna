// The DOM globals must exist before Radix loads: keep this import first.
import { createTestDom, type TestDom } from "../../test-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTranslator } from "@app/i18n";

import { runningProgress } from "./source-panel-fixtures";
import { SourceStrip } from "./SourceStrip";
import { stripModel } from "./source-strip-model";

// The section ruler of the generation strip, drawn at a measured width (eighth reading, review):
// small sections merge into one segment that says "+N seções" and names at most three of them.

let dom: TestDom;
const rulerWidth = 600;

beforeEach(() => {
  dom = createTestDom();
  Object.defineProperty(globalThis, "ResizeObserver", {
    configurable: true,
    writable: true,
    value: class {
      constructor(
        private readonly report: (entries: { contentRect: { width: number } }[]) => void
      ) {}
      observe() {
        this.report([{ contentRect: { width: rulerWidth } }]);
      }
      unobserve() {}
      disconnect() {}
    }
  });
});
afterEach(async () => {
  await dom.dispose();
});

const t = createTranslator("pt-BR");
const now = Date.UTC(2026, 10, 22, 12, 0, 0);

/** One wide section, then `small` sections of `share` each, then a wide one. */
function progressWith(small: number, share: number) {
  const base = runningProgress(now);
  const wide = (1 - small * share) / 2;
  return {
    ...base,
    sections: [
      { title: "Introdução", share: wide, notes: 3, state: "done" as const },
      ...Array.from({ length: small }, (_, index) => ({
        title: `Seção curta ${index + 1}`,
        share,
        notes: 0,
        state: (index === 3 ? "reading" : index < 3 ? "done" : "pending") as
          "done" | "reading" | "pending"
      })),
      { title: "Conclusão", share: wide, notes: 0, state: "pending" as const }
    ]
  };
}

async function draw(progress: ReturnType<typeof progressWith>) {
  await dom.render(
    <SourceStrip
      t={t}
      model={stripModel(progress, now)}
      cost={{ status: "idle" }}
      action={{ status: "idle" }}
      actions={{ onAsk: () => undefined, onRun: () => undefined, onChooseModel: () => undefined }}
    />
  );
  return [...dom.host.querySelectorAll<HTMLElement>('[role="listitem"]')];
}

describe("the section ruler's merged segment", () => {
  it("says '+N seções' and names at most its first three, in its label and its title", async () => {
    const items = await draw(progressWith(30, 0.009));
    const merged = items.find((item) => item.hasAttribute("data-merged"));
    expect(merged?.getAttribute("data-merged")).toBe("30");
    const label = merged?.getAttribute("aria-label") ?? "";
    expect(label).toMatch(/^\+30 seções: Seção curta 1 · Seção curta 2 · Seção curta 3 …: /u);
    expect(label).not.toContain("Seção curta 4");
    expect(merged?.getAttribute("title")).toContain("+30 seções");
    // The wide sections around it keep their own title.
    expect(items[0]?.getAttribute("aria-label")).toBe("Introdução: pronta");
  });

  it("labels a merged segment of 44 px or more '+N seções', never the joined titles", async () => {
    const items = await draw(progressWith(30, 0.009));
    const merged = items.find((item) => item.hasAttribute("data-merged"))!;
    // 30 sections of 0.9 % over 600 px: well over the 44 px a name needs.
    const shown = merged.querySelector("span");
    expect(shown?.textContent).toBe("+30 seções");
    expect(shown?.textContent).not.toContain("Seção curta");
  });

  it("merges only runs of small sections: a few narrow ones among wide ones stay whole", async () => {
    const items = await draw(progressWith(2, 0.3));
    expect(items.some((item) => item.hasAttribute("data-merged"))).toBe(false);
  });

  it("explains the bar's three looks in a line of 12 px or more while it is generating", async () => {
    await draw(progressWith(2, 0.3));
    const key = dom.host.querySelector("[data-ruler-key]");
    expect(key?.textContent).toContain("cheia: seção já virou notas");
    expect(key?.className).toContain("text-xs");
  });
});
