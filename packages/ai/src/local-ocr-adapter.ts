import {
  aiImageInputSchema,
  aiTaskRequestSchema,
  type AiModelAdapter,
  type AiModelDescriptor,
  type AiTaskRequest,
  type AiTaskResult
} from "./contracts.js";
import { localRequestDeadlineMs, type LocalAdapterOptions } from "./local-adapters.js";
import type { MlxHelperTextResult } from "./local-runtime-protocol.js";
import { MlxHelperHost, type MlxHelperCallOptions, type MlxOcrInput } from "./mlx-helper-host.js";
import type { MlxRuntimeConfigInput } from "./runtime-config.js";

/**
 * What the local OCR model is sent for one image. LightOnOCR-3 reads an image with an empty prompt
 * (its own convention; the application's OCR prompt is for remote writers). The vision encoder sees
 * at most `maxPixels`: a display formula cropped at 200 dpi is far smaller, and the cap bounds memory
 * for an unusually large crop (2,000,000 pixels of a whole page peaked at 6.4 GB in the bench).
 */
export const localOcrDefaults = {
  prompt: "",
  maxPixels: 1_000_000,
  maxTokens: 1_024
} as const;

export interface MlxOcrAdapterOptions extends LocalAdapterOptions {
  helperPath: string;
  /** Deadline of one image from the start of its execution; defaults to the `ocr` class's. */
  timeoutMs?: number;
  runtimeConfig?: MlxRuntimeConfigInput;
  /** The helper shared with the other local adapters (one helper process, D18). */
  host?: MlxHelperHost;
}

type MlxOcr = (input: MlxOcrInput, options: MlxHelperCallOptions) => Promise<MlxHelperTextResult>;

/**
 * A local document OCR model (`document-ocr`) on the MLX helper's `ocr` command: one image per call,
 * the answer as the model wrote it (its caller normalizes it). The model holds the helper's
 * generative slot, so the desktop makes it resident like a writer.
 */
export class MlxOcrAdapter implements AiModelAdapter {
  private readonly host: MlxHelperHost | null;
  private readonly ownsHost: boolean;
  private readonly ocr: MlxOcr;

  public constructor(
    private readonly options: MlxOcrAdapterOptions,
    ocr?: MlxOcr
  ) {
    this.ownsHost = !ocr && !options.host;
    this.host = ocr
      ? null
      : (options.host ??
        new MlxHelperHost({
          helperPath: options.helperPath,
          ...(options.runtimeConfig ? { config: options.runtimeConfig } : {})
        }));
    this.ocr = ocr ?? ((input, callOptions) => this.host!.ocr(input, callOptions));
  }

  public describe(): AiModelDescriptor {
    return {
      providerId: "local-mlx",
      modelId: this.options.modelId,
      runtime: "local",
      capabilities: this.options.capabilities,
      parameterCapabilities: {},
      limits: { maxPixels: localOcrDefaults.maxPixels, maxTokens: localOcrDefaults.maxTokens },
      requirements: {
        adapter: "mlx-swift-lm",
        kind: "ocr",
        modelPath: this.options.modelPath,
        ...(this.options.repository ? { repository: this.options.repository } : {}),
        ...(this.options.revision ? { revision: this.options.revision } : {}),
        ...(this.options.quantization ? { quantization: this.options.quantization } : {})
      }
    };
  }

  public canHandle(request: AiTaskRequest): boolean {
    return (
      request.taskType === "document-ocr" && this.options.capabilities.includes("document-ocr")
    );
  }

  public isLoaded(): boolean {
    return this.host?.loadedModel("generate") === this.options.modelPath;
  }

  public async run(request: AiTaskRequest, signal?: AbortSignal): Promise<AiTaskResult> {
    const input = aiTaskRequestSchema.parse(request);
    if (!this.canHandle(input)) throw new Error("errors.ai.noCompatibleModel");
    const parsed = aiImageInputSchema.safeParse(input.input);
    // One image per call: the import sends each formula crop on its own.
    if (!parsed.success || parsed.data.images.length !== 1)
      throw new Error("errors.common.validationFailed");
    const image = parsed.data.images[0]!;
    const timeoutMs =
      this.options.timeoutMs ?? localRequestDeadlineMs(input, this.options.localDeadlines);
    let result: MlxHelperTextResult;
    try {
      result = await this.ocr(
        {
          modelPath: this.options.modelPath,
          image: image.base64,
          prompt: localOcrDefaults.prompt,
          maxPixels: localOcrDefaults.maxPixels,
          maxTokens: localOcrDefaults.maxTokens
        },
        { timeoutMs, ...(signal ? { signal } : {}) }
      );
    } catch (error) {
      // A helper that does not announce `ocr` is an older build: retrying never fixes it.
      if (this.host?.capabilities && !this.host.supports("ocr"))
        throw new Error("errors.localModels.ocrUnsupported", { cause: error });
      throw error;
    }
    return {
      taskType: input.taskType,
      output: result.output,
      providerId: "local-mlx",
      modelId: this.options.modelId,
      runtime: "local",
      durationMs: result.durationMs,
      ...(result.outputTokens !== undefined ? { outputTokens: result.outputTokens } : {})
    };
  }

  public async dispose(): Promise<void> {
    if (this.ownsHost) await this.host?.dispose();
  }
}
