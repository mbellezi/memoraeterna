// The DOM globals must exist before Radix loads: keep this import first.
import { createTestDom, type TestDom } from "../../test-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTranslator } from "@app/i18n";
import type { ImportEstimate as Estimate } from "@app/domain";

import type { ChunkBasis } from "../../../components/onboarding/import-estimate";
import { defaultProcessingPlan } from "../../add/plan-options";
import { ImportEstimate, type EstimateVariant } from "./ImportEstimate";

/**
 * The cost line in each state, over a stub of `budget.estimateImport`: what a priced route asks, no
 * extra cost on a subscription, nothing to pay on this computer, no writing model, nothing for
 * storing, the wait, and the failure with its retry. Each state names its sentence and its glyph.
 */

const en = createTranslator("en");
const ptBR = createTranslator("pt-BR");
let dom: TestDom;

beforeEach(() => {
  dom = createTestDom();
});
afterEach(async () => {
  await dom.dispose();
});

const settle = async (rounds = 3) => {
  for (let round = 0; round < rounds; round += 1)
    await dom.act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
};
const text = () => dom.document.body.textContent ?? "";
const click = (element: Element) =>
  dom.act(() => void element.dispatchEvent(new dom.window.Event("click", { bubbles: true })));
const buttonNamed = (label: string) =>
  [...dom.document.querySelectorAll("button")].find((candidate) =>
    candidate.textContent?.includes(label)
  );
const glyph = () => dom.document.querySelector("[data-glyph]")?.getAttribute("data-glyph") ?? null;
const state = () => dom.document.querySelector("[data-cost]")?.getAttribute("data-cost") ?? null;
const heavy = () =>
  [...dom.document.querySelectorAll(".font-medium")].map((element) => element.textContent);
const tone = () => dom.document.querySelector("[data-tone]")?.getAttribute("data-tone") ?? null;

const known: ChunkBasis = { kind: "known", chunks: 40 };
const fullKnowledge = defaultProcessingPlan("full_knowledge");

function answering(estimate: Estimate) {
  return vi.fn(() => Promise.resolve(estimate));
}

/** One stable `api` per stub, as the product's is: a new function would be a new question. */
const apis = new WeakMap<object, () => { estimateImport: ReturnType<typeof answering> }>();
function apiOf(estimateImport: ReturnType<typeof answering>) {
  const api = apis.get(estimateImport) ?? (() => ({ estimateImport }));
  apis.set(estimateImport, api);
  return api;
}

async function show(
  estimateImport: ReturnType<typeof answering>,
  options: {
    plan?: ReturnType<typeof defaultProcessingPlan>;
    basis?: ChunkBasis;
    t?: typeof en;
    variant?: EstimateVariant;
    review?: boolean;
    model?: string;
    onOpenAiSettings?: () => void;
  } = {}
) {
  await dom.render(
    <ImportEstimate
      t={options.t ?? en}
      plan={options.plan ?? fullKnowledge}
      basis={options.basis ?? known}
      variant={options.variant ?? "row"}
      api={apiOf(estimateImport)}
      {...(options.review === undefined ? {} : { review: options.review })}
      {...(options.model ? { model: options.model } : {})}
      {...(options.onOpenAiSettings ? { onOpenAiSettings: options.onOpenAiSettings } : {})}
    />
  );
  await settle();
}

describe("the import's cost line", () => {
  it("says the amount a priced route asks for this file, with a money glyph", async () => {
    const estimateImport = answering({
      billing: "per_token",
      usd: 0.42,
      known: true,
      priceTableVersion: "v1"
    });
    await show(estimateImport);
    expect(estimateImport).toHaveBeenCalledWith({ chunkCount: 40 });
    expect(text()).toBe("About $0.42 for this import.");
    expect(heavy(), "the figure is set heavier than its sentence").toEqual(["About $0.42"]);
    expect(glyph()).toBe("money");
    expect(tone(), "an amount speaks of spending: the primary ink").toBe("money");
    expect(state()).toBe("metered");
    expect(dom.document.querySelector('section[aria-label="Estimated cost"]')).toBeTruthy();
  });

  it("puts a guessed price in the same sentence, never in a second line", async () => {
    await show(
      answering({ billing: "per_token", usd: 0.42, known: false, priceTableVersion: "v1" })
    );
    expect(text()).toBe("About $0.42 for this import (this model's price is an estimate).");
    expect(dom.document.querySelectorAll("section p").length).toBe(0);
  });

  it("says less than a cent when the amount would round to nothing", async () => {
    await show(
      answering({ billing: "per_token", usd: 0.003, known: true, priceTableVersion: "v1" })
    );
    expect(text()).toBe("Less than $0.01 for this import.");
    expect(heavy()).toEqual(["Less than $0.01"]);
  });

  it("says at least the amount when the file is larger than what was read, in the interface language", async () => {
    await show(
      answering({ billing: "per_token", usd: 1.5, known: true, priceTableVersion: "v1" }),
      { basis: { kind: "atLeast", chunks: 13 }, t: ptBR }
    );
    expect(text()).toMatch(
      /^Pelo menos US\$\s1,50 para esta importação \(só parte do arquivo foi lida\)\.$/u
    );
  });

  it("says a checked review shows the estimate before importing, in the primary ink with the money glyph", async () => {
    const priced = answering({
      billing: "per_token",
      usd: 0,
      known: true,
      priceTableVersion: "v1"
    });
    await show(priced, { basis: { kind: "unknown" }, review: true, variant: "caption", t: ptBR });
    expect(text()).toBe("Este modelo cobra por uso. Você vê a estimativa antes de importar.");
    expect(glyph()).toBe("money");
    expect(tone()).toBe("money");
    expect(state()).toBe("metered");
  });

  it("asks attention on a priced route when the review is not checked: the warning glyph, never danger", async () => {
    const priced = answering({
      billing: "per_token",
      usd: 0,
      known: true,
      priceTableVersion: "v1"
    });
    await show(priced, {
      basis: { kind: "unknown" },
      review: false,
      variant: "caption",
      t: ptBR,
      model: "gpt-4.1"
    });
    expect(text()).toBe(
      "O modelo gpt-4.1 cobra por uso. Sem a revisão da estrutura, um arquivo é importado sem mostrar o custo antes."
    );
    expect(glyph()).toBe("attention");
    expect(state()).toBe("meteredAttention");
    expect(tone()).toBe("money");
    const html = dom.document.querySelector("section")?.innerHTML ?? "";
    expect(html).toContain("text-warning");
    expect(html).not.toContain("danger");
    // The checkbox is no new question for the price: one read.
    await show(priced, { basis: { kind: "unknown" }, review: true, variant: "caption", t: ptBR });
    expect(priced).toHaveBeenCalledTimes(1);
  });

  it("names the model in a guessed price, and says this model when the route names none", async () => {
    const guessed = answering({
      billing: "per_token",
      usd: 0.42,
      known: false,
      priceTableVersion: "v1"
    });
    await show(guessed, { model: "gpt-4.1" });
    expect(text()).toBe("About $0.42 for this import (the price for gpt-4.1 is an estimate).");
    await show(guessed);
    expect(text()).toBe("About $0.42 for this import (this model's price is an estimate).");
  });

  it("tells the host whether the line is for a priced route", async () => {
    const onPaid = vi.fn();
    await dom.render(
      <ImportEstimate
        t={en}
        plan={fullKnowledge}
        basis={known}
        variant="caption"
        onPaid={onPaid}
        api={apiOf(
          answering({ billing: "per_token", usd: 1, known: true, priceTableVersion: "v1" })
        )}
      />
    );
    await settle();
    expect(onPaid).toHaveBeenLastCalledWith(true);
    await dom.render(
      <ImportEstimate
        t={en}
        plan={defaultProcessingPlan("import_only")}
        basis={known}
        variant="caption"
        onPaid={onPaid}
      />
    );
    await settle();
    expect(onPaid).toHaveBeenLastCalledWith(false);
  });

  it("never invents an amount for a file whose size is not known and no review was asked about", async () => {
    await show(answering({ billing: "per_token", usd: 0, known: true, priceTableVersion: "v1" }), {
      basis: { kind: "unknown" }
    });
    expect(text()).toContain("The size of the source is not known yet, so there is no estimate.");
    expect(text()).not.toContain("$");
  });

  it("says a subscription route has no extra cost, with a check glyph and no number", async () => {
    await show(answering({ billing: "subscription" }), { t: ptBR });
    expect(text()).toBe("Sem custo extra: esta importação usa sua assinatura do ChatGPT.");
    expect(text()).not.toMatch(/\d/u);
    expect(glyph()).toBe("minus");
    expect(tone(), "a no-cost line stays in the secondary ink").toBe("quiet");
    expect(state()).toBe("subscription");
  });

  it("says a model on this computer costs nothing, with a laptop", async () => {
    await show(answering({ billing: "local" }), { t: ptBR });
    expect(text()).toBe("Roda neste computador. Sem\u00a0custo.");
    expect(glyph()).toBe("laptop");
  });

  it("says what really happens when no writing model is ready, and offers Settings › IA", async () => {
    const onOpenAiSettings = vi.fn();
    await show(answering({ billing: "none" }), { onOpenAiSettings, t: ptBR });
    expect(text()).toContain(
      "Nenhum modelo de escrita está pronto: a fonte fica só pesquisável, sem notas. Sem\u00a0custo\u00a0· Configurar modelo"
    );
    expect(glyph()).toBe("info");
    expect(text(), "no full stop before the dot").not.toContain(".\u00a0·");
    await click(buttonNamed("Configurar modelo")!);
    expect(onOpenAiSettings).toHaveBeenCalledTimes(1);
  });

  it("offers no action for that state when the host has nowhere to go", async () => {
    await show(answering({ billing: "none" }));
    expect(buttonNamed("Set up a model")).toBeUndefined();
  });

  it("says a searchable plan uses no writing model, and asks no one", async () => {
    const estimateImport = answering({ billing: "subscription" });
    await show(estimateImport, { plan: defaultProcessingPlan("search_ready") });
    expect(text()).toBe("This mode does not write notes with AI. No\u00a0cost.");
    expect(glyph()).toBe("minus");
    expect(estimateImport).not.toHaveBeenCalled();
  });

  it("says storing alone does not use AI, so the line never disappears", async () => {
    const estimateImport = answering({ billing: "subscription" });
    await show(estimateImport, { plan: defaultProcessingPlan("import_only"), t: ptBR });
    expect(text()).toBe("Só guardar não usa IA. Sem\u00a0custo.");
    expect(state()).toBe("storeOnly");
    expect(glyph(), "nothing owed: a dash, not a check, a coin or a ban").toBe("minus");
    expect(estimateImport).not.toHaveBeenCalled();
  });

  it("says it is estimating while the price is read, with the running ring", async () => {
    await show(
      vi.fn(() => new Promise<Estimate>(() => undefined)),
      { t: ptBR }
    );
    expect(text()).toBe("Estimando o custo…");
    expect(glyph()).toBe("ring");
    expect(dom.document.querySelector('[role="alert"]')).toBeNull();
  });

  it("says a failed estimate does not stop the import, quietly, and reads again on Try again", async () => {
    const estimateImport = vi
      .fn<() => Promise<Estimate>>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue({ billing: "local" });
    await show(estimateImport);
    expect(text()).toContain(
      "The cost could not be estimated. You can import without seeing the amount first\u00a0· Try again"
    );
    expect(glyph(), "a quiet question mark, never a red triangle").toBe("help");
    expect(dom.document.querySelector("section")?.innerHTML).not.toMatch(/danger|triangle/iu);
    expect(buttonNamed("Try again"), "a retry beside the failure").toBeTruthy();
    await click(buttonNamed("Try again")!);
    await settle();
    expect(estimateImport).toHaveBeenCalledTimes(2);
    expect(text()).toContain("Runs on this computer. No\u00a0cost.");
    expect(buttonNamed("Try again")).toBeUndefined();
  });

  it("reads again when the plan changes, and not for the same plan drawn again", async () => {
    const estimateImport = answering({ billing: "local" });
    await show(estimateImport);
    await show(estimateImport);
    expect(estimateImport).toHaveBeenCalledTimes(1);
    await show(estimateImport, { plan: defaultProcessingPlan("summary") });
    expect(estimateImport).toHaveBeenCalledTimes(2);
  });

  it("is a row on the confirmation and a caption in the sheet, the same words in both", async () => {
    await show(answering({ billing: "local" }), { variant: "row" });
    expect(dom.document.querySelector("section")?.className).toContain("text-sm");
    await show(answering({ billing: "local" }), { variant: "caption" });
    expect(dom.document.querySelector("section")?.className).toContain("text-xs");
    expect(text()).toBe("Runs on this computer. No\u00a0cost.");
  });
});

describe("the wait's ellipsis", () => {
  it("is the single character U+2026 in every locale, never three dots", () => {
    for (const locale of ["en", "pt-BR", "es", "fr", "it"] as const) {
      const line = createTranslator(locale)("import.cost.loading");
      expect(line.endsWith("\u2026"), locale).toBe(true);
      expect(line, locale).not.toContain("...");
    }
  });
});
