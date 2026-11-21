// The DOM globals must exist before Radix loads: keep this import first.
import { createTestDom, type TestDom } from "../../test-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTranslator } from "@app/i18n";
import type { ImportEstimate as Estimate } from "@app/domain";

import type { ChunkBasis } from "../../../components/onboarding/import-estimate";
import { defaultProcessingPlan } from "../../add/plan-options";
import { ImportEstimate } from "./ImportEstimate";

/**
 * The cost line in each state, over a stub of `budget.estimateImport`: the amount of a priced route,
 * "not metered" on a subscription, nothing to pay on this computer, nothing at all for storing,
 * the wait, and the failure with its retry.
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
const retry = () =>
  [...dom.document.querySelectorAll("button")].find((candidate) =>
    candidate.textContent?.includes("Try again")
  );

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
  } = {}
) {
  await dom.render(
    <ImportEstimate
      t={options.t ?? en}
      plan={options.plan ?? fullKnowledge}
      basis={options.basis ?? known}
      api={apiOf(estimateImport)}
    />
  );
  await settle();
}

describe("the import's cost line", () => {
  it("says the amount a priced route asks for this file, and that an unlisted price is an estimate", async () => {
    const estimateImport = answering({
      billing: "per_token",
      usd: 0.42,
      known: false,
      priceTableVersion: "v1"
    });
    await show(estimateImport);
    expect(estimateImport).toHaveBeenCalledWith({ chunkCount: 40 });
    expect(text()).toContain("About $0.42 for this import.");
    expect(text()).toContain("This model's price is an estimate.");
    expect(dom.document.querySelector('section[aria-label="Estimated cost"]')).toBeTruthy();
  });

  it("says at least the amount when the file is larger than what was read, in the interface language", async () => {
    await show(
      answering({ billing: "per_token", usd: 1.5, known: true, priceTableVersion: "v1" }),
      { basis: { kind: "atLeast", chunks: 13 }, t: ptBR }
    );
    expect(text()).toMatch(/Pelo menos US\$\s1,50 para esta importação\./u);
    expect(text()).toContain("O arquivo é maior que a parte lida até agora.");
    expect(text()).not.toContain("estimativa");
  });

  it("never invents an amount for a file whose size is not known yet", async () => {
    await show(answering({ billing: "per_token", usd: 0, known: true, priceTableVersion: "v1" }), {
      basis: { kind: "unknown" }
    });
    expect(text()).toContain("The size of the source is not known yet");
    expect(text()).not.toContain("$");
  });

  it("says a subscription route is not metered, without a number", async () => {
    await show(answering({ billing: "subscription" }));
    expect(text()).toContain("Not metered: this import uses your ChatGPT subscription");
    expect(text()).not.toMatch(/\$\d/u);
  });

  it("says a model on this computer costs nothing", async () => {
    await show(answering({ billing: "local" }));
    expect(text()).toContain("Runs on this computer. No cost.");
  });

  it("says that no writing model is ready, so nothing is spent", async () => {
    await show(answering({ billing: "none" }));
    expect(text()).toContain("No writing model is ready");
  });

  it("says a searchable plan spends nothing, and asks no one", async () => {
    const estimateImport = answering({ billing: "subscription" });
    await show(estimateImport, { plan: defaultProcessingPlan("search_ready") });
    expect(text()).toContain("This plan does not use a writing model. Nothing is spent.");
    expect(estimateImport).not.toHaveBeenCalled();
  });

  it("draws nothing at all for storing alone, and asks no one", async () => {
    const estimateImport = answering({ billing: "subscription" });
    await show(estimateImport, { plan: defaultProcessingPlan("import_only") });
    expect(dom.document.body.innerHTML).not.toContain("section");
    expect(text()).toBe("");
    expect(estimateImport).not.toHaveBeenCalled();
  });

  it("says it is estimating while the price is read", async () => {
    await show(vi.fn(() => new Promise<Estimate>(() => undefined)));
    expect(text()).toContain("Estimating the cost…");
  });

  it("names a failed read and reads again on Try again, never stopping anything", async () => {
    const estimateImport = vi
      .fn<() => Promise<Estimate>>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue({ billing: "local" });
    await show(estimateImport);
    expect(text()).toContain("The cost could not be estimated.");
    expect(retry(), "a retry beside the failure").toBeTruthy();
    await click(retry()!);
    await settle();
    expect(estimateImport).toHaveBeenCalledTimes(2);
    expect(text()).toContain("Runs on this computer. No cost.");
    expect(retry()).toBeUndefined();
  });

  it("reads again when the plan changes, and not for the same plan drawn again", async () => {
    const estimateImport = answering({ billing: "local" });
    await show(estimateImport);
    await show(estimateImport);
    expect(estimateImport).toHaveBeenCalledTimes(1);
    await show(estimateImport, { plan: defaultProcessingPlan("summary") });
    expect(estimateImport).toHaveBeenCalledTimes(2);
  });
});
