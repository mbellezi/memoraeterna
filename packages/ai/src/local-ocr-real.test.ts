import { existsSync } from "node:fs";

import { afterAll, describe, expect, it } from "vitest";

import { ocrFormulaFixture, readsOcrFixture } from "./fixtures/ocr-formula.js";
import { MlxOcrAdapter } from "./local-ocr-adapter.js";
import { MlxHelperHost } from "./mlx-helper-host.js";

/**
 * The local OCR model on the real MLX helper: `MEMORA_OCR_MODEL_PATH` names an installed
 * LightOnOCR-3 folder and `MEMORA_MLX_HELPER_PATH` a helper that announces `ocr`. Skipped without
 * them; about 1.5 GB of memory and a few seconds.
 */
const modelPath = process.env.MEMORA_OCR_MODEL_PATH ?? "";
const helperPath = process.env.MEMORA_MLX_HELPER_PATH ?? "";
const available = existsSync(modelPath) && existsSync(helperPath);

describe.skipIf(!available)("LightOnOCR-3 on the real MLX helper", () => {
  const host = new MlxHelperHost({ helperPath });
  afterAll(() => host.dispose());

  it("reads the formula fixture as LaTeX and holds the generative slot", async () => {
    const adapter = new MlxOcrAdapter({
      modelId: "lightonocr-3",
      modelPath,
      capabilities: ["document-ocr", "offline", "local-files"],
      helperPath,
      host
    });
    const result = await adapter.run({
      taskType: "document-ocr",
      workloadClass: "ocr",
      input: { text: "", images: [ocrFormulaFixture] },
      requiredCapabilities: ["document-ocr"],
      parameters: {},
      metadata: {}
    });
    expect(typeof result.output).toBe("string");
    expect(readsOcrFixture(result.output as string)).toBe(true);
    expect(result.output).toMatch(/\\frac/u);
    expect(host.supports("ocr")).toBe(true);
    expect(adapter.isLoaded()).toBe(true);
    expect(await host.unload("generate")).toBe("unloaded");
  }, 120_000);
});
