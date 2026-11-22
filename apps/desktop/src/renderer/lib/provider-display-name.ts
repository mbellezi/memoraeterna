import type { Translator } from "@app/i18n";

/** The provider kinds a person connects in the app, by the id the AI service stores. */
export type ProviderDisplayKind = "openai-codex" | "openai-compatible" | "google";

/**
 * The display name a provider is saved under when the app names it: the one place the first run's
 * writer and Settings' "add a model" take it from, so a provider reads the same wherever it was
 * connected. It is display data only (Privacy's table, the judge's disclosure): no request to a
 * provider carries it, and a model id is never the name. Settings shows a name the app gave as the
 * kind's label in the person's language (`settings/sections/ai/provider-names.ts`).
 */
export function providerDisplayName(t: Translator, kind: ProviderDisplayKind): string {
  switch (kind) {
    case "openai-codex":
      return t("settings.ai.openAiCodex");
    case "openai-compatible":
      return t("settings.ai.openAiCompatible");
    case "google":
      return t("settings.ai.google");
  }
}
