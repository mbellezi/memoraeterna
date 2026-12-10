import type { AiInputImage } from "../contracts.js";

/**
 * A rendered display formula, h'(M) = \frac{\partial h(MN)}{\partial M}, cropped from page 6 of
 * an open-access article (CC BY) of the Revista Brasileira de Ensino de Física, as a 16-level
 * grayscale PNG. The `ocr` class test and the install check of a local OCR model send it and pass
 * when {@link readsOcrFixture} accepts the answer.
 */
export const ocrFormulaFixture: AiInputImage = {
  mediaType: "image/png",
  base64:
    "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"
};

/** Whether an answer reads the fixture as a formula: a LaTeX fraction or an equals sign. */
export function readsOcrFixture(answer: string): boolean {
  return /\\d?frac\s*\{/u.test(answer) || answer.includes("=");
}
