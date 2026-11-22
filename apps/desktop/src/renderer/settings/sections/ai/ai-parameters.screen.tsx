import { useState } from "react";

import type { AiModelParameterCapabilities, AiModelParameters } from "../../../../shared/ipc";
import { screenTranslator } from "../../../workspace/screen-locale";
import type { ScreenModule } from "../../../workspace/surfaces";
import { promptDefinition } from "@app/domain";
import { AiParameterFields } from "./AiParameterFields";
import { PromptField } from "./PromptsSettingsView";

export const surface = "settings-ai-parameters";

const t = screenTranslator();

/** What a remote chat model lets the person set, and the embedding model's one choice. */
const chatCapabilities: AiModelParameterCapabilities = {
  contextWindow: { min: 1024, max: 400000, step: 1024 },
  temperature: { min: 0, max: 2, step: 0.1 },
  maxTokens: { min: 1, max: 128000 },
  reasoning: { levels: ["off", "low", "medium", "high"], maxTokens: { min: 1024, max: 32000 } },
  topP: { min: 0, max: 1, step: 0.05 },
  seed: { min: 0 }
};
const embeddingCapabilities: AiModelParameterCapabilities = {
  dimensions: { values: [256, 768, 1024] }
};

/**
 * The parameter fields of a profile task and of a local embedding model, over their own state. The
 * fields read nothing from `window.app`, so every mode shows the same page.
 */
export const fullWindow = true;

export const fixtures: ScreenModule["fixtures"] = { success: {}, empty: {} };

function Screen() {
  const [chat, setChat] = useState<AiModelParameters>({ temperature: 0.4, reasoningLevel: "low" });
  const [embedding, setEmbedding] = useState<AiModelParameters>({ dimensions: 768 });
  return (
    <div className="h-screen overflow-y-auto bg-background p-4 text-foreground">
      <div className="mx-auto grid max-w-3xl gap-4 bg-surface p-4">
        <AiParameterFields
          remote
          value={chat}
          onChange={setChat}
          capabilities={chatCapabilities}
          t={t}
        />
        <PromptField
          definition={promptDefinition("summary.short")}
          field={promptDefinition("summary.short").fields[0]!}
          text={"Summarize %chunks% for %reader% in two lines."}
          onChange={() => undefined}
          language="pt-BR"
          t={t}
          errors={[{ code: "prompts.errors.unknown_variable", variable: "reader" }]}
        />
        <AiParameterFields
          embeddingOnly
          value={embedding}
          onChange={setEmbedding}
          capabilities={embeddingCapabilities}
          t={t}
        />
      </div>
    </div>
  );
}

export function render() {
  return <Screen />;
}
