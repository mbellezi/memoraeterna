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
