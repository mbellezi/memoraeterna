import { createTranslator, supportedLanguageCodes } from "@app/i18n";
import { describe, expect, it } from "vitest";

import { givenNameOf } from "../settings/sections/ai/provider-names";
import { providerDisplayName, type ProviderDisplayKind } from "./provider-display-name";

const kinds: readonly ProviderDisplayKind[] = ["openai-codex", "openai-compatible", "google"];

describe("the name a provider is saved under", () => {
  it("is the kind's own name, never a model id", () => {
    const en = createTranslator("en");
    expect(kinds.map((kind) => providerDisplayName(en, kind))).toEqual([
      "ChatGPT subscription (OAuth)",
      "OpenAI-compatible",
      "Google Gemini"
    ]);
  });

  it.each(supportedLanguageCodes.flatMap((code) => kinds.map((kind) => [code, kind] as const)))(
    "%s %s: Settings recognises it as a name the app gave, and shows it as the kind's label",
    (code, kind) => {
      const t = createTranslator(code);
      const stored = providerDisplayName(t, kind);
      expect(givenNameOf(t, { provider: kind, displayName: stored })).not.toBeNull();
      // Another kind's provider with the same text is the person's own (R4), never renamed.
      const other = kinds.find((candidate) => candidate !== kind)!;
      expect(givenNameOf(t, { provider: other, displayName: stored })).toBeNull();
    }
  );
});
