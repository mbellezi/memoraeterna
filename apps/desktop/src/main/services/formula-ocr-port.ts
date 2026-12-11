import type { AiService } from "./ai-service.js";
import type { FormulaOcrPort } from "./formula-reader.js";
import { renderPrompt } from "./prompt-runtime.js";

/** Failures that mean the OCR route stopped answering for good during an import. */
const routeGoneKeys = [
  "errors.ai.ocrRouteEmpty",
  "errors.localModels.ocrUnsupported",
  "errors.common.notFound"
];

/**
 * The view an import has of the OCR route (`class:ocr`, operation `formula_ocr`): ready when the route
 * has a model, and each formula crop sent through `runImageTask`, audited like every AI call. The
 * person started the import and waits on it: P1, spent for the user.
 */
export function createFormulaOcrPort(getAi: () => AiService | null): FormulaOcrPort {
  return {
    async ready() {
      const ai = getAi();
      if (!ai) return false;
      const locality = await ai.taskRouteLocality("document-ocr", {
        workloadClass: "ocr",
        operation: "formula_ocr"
      });
      return locality !== null;
    },
    async read(image, signal) {
      const ai = getAi();
      if (!ai) return { kind: "unavailable" };
      try {
        const result = await ai.runImageTask(
          "document-ocr",
          { text: renderPrompt("ocr.formula"), images: [image] },
          {
            operation: "formula_ocr",
            stage: "formula_ocr",
            origin: "import",
            workloadClass: "ocr",
            priority: "P1",
            budgetClass: "user"
          },
          signal
        );
        return { kind: "answer", text: typeof result.output === "string" ? result.output : "" };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (routeGoneKeys.includes(message)) return { kind: "unavailable" };
        throw error;
      }
    }
  };
}
