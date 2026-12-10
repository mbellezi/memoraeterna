import { randomUUID } from "node:crypto";
import { mkdir, readFile, rm } from "node:fs/promises";
import { resolve, sep } from "node:path";

import {
  normalizeFormulaLatex,
  type ConversionProgressListener,
  type FormulaImages,
  type FormulaReader
} from "@app/conversion";

/**
 * The OCR route as the import sees it. `ready` says whether the route has a model now (an empty
 * route, or a Local preset without the local OCR model, leaves formulas undecoded); `read` sends one
 * crop through the route (`class:ocr`, audited like every AI call) and returns the model's answer,
 * or `unavailable` when the route stopped answering for good (no model, sign-in gone, model
 * removed): the formulas not read yet then stay undecoded instead of failing one by one. A thrown
 * error leaves only its own formula undecoded.
 */
export interface FormulaOcrPort {
  ready(): Promise<boolean>;
  read(
    image: { mediaType: "image/png"; base64: string },
    signal?: AbortSignal
  ): Promise<{ kind: "answer"; text: string } | { kind: "unavailable" }>;
}

function isAbort(error: unknown, signal: AbortSignal | undefined): boolean {
  return (
    signal?.aborted === true ||
    (error instanceof Error && (error.name === "AbortError" || error.name === "CanceledError"))
  );
}

/**
 * The formula reader of an import: a private folder under the conversion folder for the sidecar's crops,
 * then each crop read through the OCR route, a few at a time (the local lane still runs one call at
 * a time), with its answer normalized to LaTeX or refused.
 */
export function createFormulaReader(options: {
  port: FormulaOcrPort;
  conversionDirectory: string;
  maxFormulas: number;
  concurrency: number;
}): FormulaReader {
  const active = new Set<string>();
  return {
    async begin() {
      if (!(await options.port.ready().catch(() => false))) return null;
      const directory = resolve(options.conversionDirectory, `formulas-${randomUUID()}`);
      await mkdir(directory, { recursive: true, mode: 0o700 });
      active.add(directory);
      return {
        directory,
        limit: options.maxFormulas,
        cleanup: async () => {
          active.delete(directory);
          await rm(directory, { recursive: true, force: true });
        }
      };
    },

    async read(
      crops: FormulaImages,
      signal: AbortSignal | undefined,
      onProgress: ConversionProgressListener | undefined
    ) {
      const readings = new Map<string, string | null>();
      for (const crop of crops.images) readings.set(crop.token, null);
      const queue = [...crops.images];
      let stopped = false;
      const report = () => {
        try {
          onProgress?.({ stage: "reading_formulas", progress: 0.99 });
        } catch {
          // Progress is best-effort.
        }
      };
      report();
      const worker = async () => {
        while (!stopped) {
          const crop = queue.shift();
          if (!crop) return;
          if (signal?.aborted) throw new DOMException("Conversion canceled.", "AbortError");
          const path = resolve(crop.imagePath);
          // The sidecar writes only inside the folder it was given; any other path is not read.
          if (![...active].some((directory) => path.startsWith(`${directory}${sep}`))) continue;
          try {
            const bytes = await readFile(path);
            const answer = await options.port.read(
              { mediaType: "image/png", base64: bytes.toString("base64") },
              signal
            );
            if (answer.kind === "unavailable") stopped = true;
            else readings.set(crop.token, normalizeFormulaLatex(answer.text));
          } catch (error) {
            if (isAbort(error, signal)) throw error;
          }
          report();
        }
      };
      const workers = Array.from(
        { length: Math.max(1, Math.min(options.concurrency, queue.length)) },
        () => worker()
      );
      await Promise.all(workers);
      return readings;
    }
  };
}
