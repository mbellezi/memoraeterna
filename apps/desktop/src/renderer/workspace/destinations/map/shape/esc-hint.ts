import type { MessageKey, Translator } from "@app/i18n";

/**
 * A band's sentence without its Esc hint ("… · Esc", "Esc shows the whole tree."). In the full window
 * Esc closes the layer (after the chart's own step), and the layer's exit says so in one place, so the
 * chart's own hint is left out there at every width: it would be shown or not by the state, not by the
 * truth. The hint is a trailing " · Esc" or a sentence that names the key, in every locale.
 */
export function withoutEsc(text: string): string {
  return text
    .replace(/\s*·\s*Esc$/u, "")
    .split(/(?<=[.!?])\s+/u)
    .filter((sentence) => !/\bEsc\b/u.test(sentence))
    .join(" ");
}

/**
 * The catalog's sentence without its Esc hint, the names put in AFTER the hint is cut: a topic whose
 * own name holds the word "Esc" keeps its sentence. The values stand in as marks while the template
 * is cut, and are given back after.
 */
export function translateWithoutEsc(
  t: Translator,
  key: MessageKey,
  values: Record<string, string | number>
): string {
  const mark = (name: string) => `\u0001${name}\u0001`;
  const marks = Object.fromEntries(Object.keys(values).map((name) => [name, mark(name)]));
  const cut = withoutEsc(t(key, { values: marks }));
  return Object.entries(values).reduce(
    (text, [name, value]) => text.split(mark(name)).join(String(value)),
    cut
  );
}
