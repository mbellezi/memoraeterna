import { readFile } from "node:fs/promises";
import { resolve, sep } from "node:path";

import type { FigureDescriber, FigureDescription, FigureToDescribe } from "@app/conversion";
import { imageInputProviders } from "@app/domain";
import { createTranslator } from "@app/i18n";

import type { AiService } from "./ai-service.js";
import { figureDescriptionOperation } from "./ai-task-parameters.js";
import { renderPrompt } from "./prompt-runtime.js";

/** The route a figure description takes: the quality writer, named by its own operation. */
const route = { operation: figureDescriptionOperation, workloadClass: "write-quality" } as const;

/** Failures that mean the writer stopped answering for good during an import. */
const routeGoneKeys = new Set([
  "errors.ai.noCompatibleModel",
  "errors.common.notFound",
  "organization.errors.modelChanged"
]);

/**
 * The prompt of one figure: what the classifier called it, its caption and its printed text. The AI
 * service adds the content language's instruction, as for every generated text.
 */
export function buildFigureDescriptionPrompt(figure: FigureToDescribe): string {
  const printed = figure.text
    .split("\n")
    .map((piece) => piece.trim())
    .filter(Boolean)
    .join(" · ");
  return renderPrompt("figures.describe", {
    figure_kind: figure.label ? figure.label.replace(/_/gu, " ") : "unknown",
    figure_caption: figure.caption.trim() || "none",
    figure_text: printed || "none"
  });
}

/** Whether a provider's refusal means the writer will not answer the next picture either. */
function stopsTheRest(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (routeGoneKeys.has(error.message)) return true;
  const { status } = error as Error & { status?: number };
  return status === 401 || status === 403 || status === 429;
}

/**
 * The figure notes' describer (F7, the owner's request of 12-10): the block titles in the content
 * language, and, when the `figure_description` route's model is a remote writer whose adapter sends
 * images (Hybrid and Cloud, or Custom), each kept picture sent with its caption and printed text and
 * described in the content language. Local, or a route without such a writer, describes nothing:
 * every picture keeps the text read inside it. The person started the import and waits on it: P1,
 * spent for the user, audited like every AI call (the images never enter the audit).
 */
export function createFigureDescriber(options: {
  getAi: () => AiService | null;
  getContentLanguage: () => Promise<string>;
  /** The conversion folder: a crop is read only from inside it. */
  conversionDirectory: string;
  figures: {
    maxDescriptions: number;
    concurrency: number;
    maxOutputTokens: number;
    callTimeoutMs: number;
    maxDescriptionChars: number;
    maxTextChars: number;
  };
}): FigureDescriber {
  const root = resolve(options.conversionDirectory);
  return {
    async begin() {
      const language = await options.getContentLanguage().catch(() => "en");
      const t = createTranslator(language);
      const titles = {
        description: t("figureNotes.descriptionTitle"),
        text: t("figureNotes.textTitle")
      };
      const limits = {
        limit: options.figures.maxDescriptions,
        concurrency: options.figures.concurrency,
        maxDescriptionChars: options.figures.maxDescriptionChars,
        maxTextChars: options.figures.maxTextChars
      };
      const ai = options.getAi();
      const writer = ai
        ? await ai.taskRouteModel("text-generation", route).catch(() => null)
        : null;
      if (
        !ai ||
        !writer ||
        writer.locality !== "remote" ||
        !imageInputProviders.includes(writer.provider)
      )
        return { titles, describe: null, writer: null, ...limits };
      const describe = async (
        figure: FigureToDescribe,
        signal?: AbortSignal
      ): Promise<FigureDescription> => {
        const path = resolve(figure.imagePath);
        // Crops are written only inside the conversion folder; any other path is not read. The
        // writer reads PNG and JPEG; a picture kept in another format keeps its read text.
        const mediaType = /\.png$/iu.test(path)
          ? ("image/png" as const)
          : /\.jpe?g$/iu.test(path)
            ? ("image/jpeg" as const)
            : null;
        if (!path.startsWith(`${root}${sep}`) || !mediaType) return { kind: "failed" };
        const bytes = await readFile(path);
        const timeout = AbortSignal.timeout(options.figures.callTimeoutMs);
        try {
          const result = await ai.runImageTask(
            "text-generation",
            {
              text: buildFigureDescriptionPrompt(figure),
              images: [{ mediaType, base64: bytes.toString("base64") }]
            },
            {
              ...route,
              stage: "figure_description",
              origin: "import",
              priority: "P1",
              budgetClass: "user"
            },
            signal ? AbortSignal.any([signal, timeout]) : timeout,
            { maxOutputTokens: options.figures.maxOutputTokens }
          );
          const text = typeof result.output === "string" ? result.output.trim() : "";
          return text ? { kind: "description", text } : { kind: "failed" };
        } catch (error) {
          if (signal?.aborted) throw error;
          return stopsTheRest(error) ? { kind: "unavailable" } : { kind: "failed" };
        }
      };
      return {
        titles,
        describe,
        writer: { provider: writer.provider, modelId: writer.modelId, operation: route.operation },
        ...limits
      };
    }
  };
}
