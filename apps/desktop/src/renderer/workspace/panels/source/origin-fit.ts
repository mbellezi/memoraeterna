import { fitLines, isFunctionWord } from "../../destinations/explore/label-fit";

/**
 * The origin band's sentence in at most `maxLines` lines of `width` px ("Aberto pela citação 2 de
 * “How does what we remember fade…”"). The Question is the person's own text: when the sentence does
 * not fit, the QUESTION is cut after its last whole word that fits (never on a function word), and
 * the sentence closes the quote after the "…", so the closing mark is never lost to a clamp. A
 * question that fits is whole. `sentenceOf` composes the sentence of the catalog around a question.
 */
export function fitOriginSentence(
  sentenceOf: (question: string) => string,
  question: string,
  measure: (text: string) => number,
  width: number,
  maxLines: number
): string[] {
  const flat = question.replace(/\s+/gu, " ").trim();
  const whole = fitLines(sentenceOf(flat), measure, width, maxLines);
  if (width <= 0 || !whole.cut) return whole.lines;
  const words = flat.split(" ");
  for (let count = words.length - 1; count >= 1; count -= 1) {
    const last = words[count - 1] ?? "";
    if (count > 1 && isFunctionWord(last.replace(/[^\p{L}\p{N}]+$/gu, ""))) continue;
    const head = words
      .slice(0, count)
      .join(" ")
      .replace(/[\s,;:.!?–—-]+$/u, "");
    const fitted = fitLines(sentenceOf(`${head}…`), measure, width, maxLines);
    if (!fitted.cut) return fitted.lines;
  }
  return fitLines(sentenceOf(`${words[0] ?? ""}…`), measure, width, maxLines).lines;
}
