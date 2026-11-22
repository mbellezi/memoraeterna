import {
  createTranslator,
  supportedLanguageCodes,
  type MessageKey,
  type Translator
} from "@app/i18n";

import { settingsRegistryV2 } from "../../../../shared/settings-registry";
import { labelOf } from "../../settings-model";
import { providerEntryId, providerKinds, type ProviderKind } from "./ai-model";

/** The onboarding's name for a provider kind, stored when the person connects it there. */
const onboardingNameKey: Record<ProviderKind, MessageKey | null> = {
  "openai-codex": "settings.ai.openAiCodex",
  "openai-compatible": "settings.ai.openAiCompatible",
  google: null
};

const entryOf = (kind: ProviderKind) =>
  settingsRegistryV2.find((candidate) => candidate.id === providerEntryId(kind));

/**
 * The names a provider of this kind gets when the app names it, in any language: the AI section's
 * label for the kind and the onboarding's name. A provider the person named (or a model id, which
 * Settings saves as the name) is not among them.
 */
function defaultNamesOf(kind: ProviderKind): Set<string> {
  const names = new Set<string>();
  const entry = entryOf(kind);
  const onboarding = onboardingNameKey[kind];
  for (const code of supportedLanguageCodes) {
    const t = createTranslator(code);
    if (entry) names.add(labelOf(t, entry));
    if (onboarding) names.add(t(onboarding));
  }
  return names;
}

const defaultNames = new Map(providerKinds.map((kind) => [kind, defaultNamesOf(kind)] as const));

type StoredProvider = { provider: string; displayName: string };

/**
 * The name of this provider's kind in this language when the stored name is one the app gave to a
 * provider of that kind (a default in any language), else null: a name the person typed, a model id,
 * or a default of ANOTHER kind (a Google provider the person called "OpenAI-compatible") is theirs.
 */
export function givenNameOf(t: Translator, provider: StoredProvider): string | null {
  const kind = providerKinds.find((candidate) => candidate === provider.provider);
  const entry = kind ? entryOf(kind) : undefined;
  return kind && entry && defaultNames.get(kind)?.has(provider.displayName)
    ? labelOf(t, entry)
    : null;
}

/**
 * A stored provider name to the name its kind has in this language, only for a name the app gave
 * (a default in any language) to a provider of that same kind: one name for such a provider in every
 * section and every language. A name the person typed, or a model id, stays as it was saved. Callers
 * that hold only the name (a route names its provider that way) get a name here when every stored
 * provider that carries it was given it by the app; when a provider of another kind carries the same
 * text as a name the person typed, the name is ambiguous and stays as saved, never renamed.
 */
export function providerNamesOf(
  t: Translator,
  providers: readonly StoredProvider[]
): Map<string, string> {
  const labels = new Map<string, string | null>();
  for (const provider of providers) {
    const label = givenNameOf(t, provider);
    const seen = labels.get(provider.displayName);
    labels.set(provider.displayName, seen === undefined || seen === label ? label : null);
  }
  const names = new Map<string, string>();
  for (const [stored, label] of labels) if (label !== null) names.set(stored, label);
  return names;
}
