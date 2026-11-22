import { createTranslator } from "@app/i18n";
import { describe, expect, it } from "vitest";

import { givenNameOf, providerNamesOf } from "./provider-names";

const pt = createTranslator("pt-BR");
const en = createTranslator("en");

describe("a provider's name by its kind", () => {
  it("renames a name the app gave to a provider of that same kind, in any language", () => {
    const providers = [
      { provider: "openai-codex", displayName: "ChatGPT subscription" },
      { provider: "openai-compatible", displayName: "Compatível com OpenAI" },
      { provider: "google", displayName: "Google Gemini" }
    ];
    expect([...providerNamesOf(pt, providers)]).toEqual([
      ["ChatGPT subscription", "Assinatura ChatGPT"],
      ["Compatível com OpenAI", "Compatível com OpenAI"],
      ["Google Gemini", "Google Gemini"]
    ]);
    expect(providerNamesOf(en, providers).get("Compatível com OpenAI")).toBe("OpenAI-compatible");
  });

  it("keeps a typed name that equals another kind's default", () => {
    const typed = { provider: "google", displayName: "ChatGPT subscription" };
    const given = { provider: "openai-codex", displayName: "ChatGPT subscription" };
    // Beside the Codex provider that was given the name, the Google provider's identical text is
    // ambiguous by name alone, so the map leaves it as saved; alone it is not in the map either.
    expect(providerNamesOf(pt, [given, typed]).has("ChatGPT subscription")).toBe(false);
    expect(providerNamesOf(pt, [typed]).size).toBe(0);
    expect(providerNamesOf(pt, [given]).get("ChatGPT subscription")).toBe("Assinatura ChatGPT");
    // By provider, each one is told apart.
    expect(givenNameOf(pt, typed)).toBeNull();
    expect(givenNameOf(pt, given)).toBe("Assinatura ChatGPT");
  });

  it("keeps a model id and a typed name, and a kind it does not know", () => {
    expect(givenNameOf(pt, { provider: "openai-codex", displayName: "gpt-5.6-luna" })).toBeNull();
    expect(
      givenNameOf(pt, { provider: "mystery", displayName: "ChatGPT subscription" })
    ).toBeNull();
  });
});
