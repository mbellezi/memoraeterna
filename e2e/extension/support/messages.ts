import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { Locale } from "./browser.ts";
import { repoRoot } from "./run.ts";

type Catalog = Record<
  string,
  { message: string; placeholders?: Record<string, { content: string }> }
>;

const folders: Record<Locale, string> = { en: "en", "pt-BR": "pt_BR" };
const cache = new Map<Locale, Catalog>();

function catalog(locale: Locale): Catalog {
  let found = cache.get(locale);
  if (!found) {
    found = JSON.parse(
      readFileSync(
        join(repoRoot, `apps/chrome-extension/public/_locales/${folders[locale]}/messages.json`),
        "utf8"
      )
    ) as Catalog;
    cache.set(locale, found);
  }
  return found;
}

/**
 * The words the extension's own catalog gives a key in a locale (what `chrome.i18n.getMessage` returns),
 * so a spec asserts the popup shows the product's words without copying them.
 */
export function words(locale: Locale, key: string, ...substitutions: string[]): string {
  const entry = catalog(locale)[key];
  if (!entry) throw new Error(`No message ${key} in ${locale}`);
  return entry.message.replace(/\$(\w+)\$/g, (_whole, name: string) => {
    const placeholder = entry.placeholders?.[name.toLowerCase()];
    const index = placeholder ? Number(placeholder.content.replace("$", "")) - 1 : -1;
    return substitutions[index] ?? "";
  });
}
