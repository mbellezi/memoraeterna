import type { AiService } from "./ai-service.js";
import { transcriptTidyOperation } from "./ai-task-parameters.js";
import { renderPrompt } from "./prompt-runtime.js";

/**
 * "Ajustar transcrição" (F7, the owner's request of 11-29): a video's transcript, often read with no
 * punctuation and broken in odd places (a page's lines, a platform's captions), is tidied by the
 * writing model: punctuation, capitalization and paragraphs, never its words. The text goes in
 * passages of whole paragraphs, a few at a time. The model's answer is never taken as it is: each
 * passage is rebuilt from the spoken words themselves, in their order, taking from the answer only
 * the case of a word it kept and the punctuation and breaks between words. A word the model
 * changed, added or dropped is the spoken one again, so the content cannot move; an answer that
 * kept too few of the words leaves its passage as it was.
 */
export const transcriptTidyLimits = {
  /** A passage's characters at most: about a thousand tokens each way. */
  passageMaxChars: 4_000,
  /** The transcript's characters at most (some eight hours of speech). */
  textMaxChars: 400_000,
  /** Passages asked at once; the lane's own limit applies beneath. */
  concurrency: 4,
  /** One passage's call, from its admission. */
  callTimeoutMs: 180_000,
  /** The share of the spoken words an answer must keep, or its passage stays as it was. */
  minKeptShare: 0.9
} as const;

export interface TranscriptTidyInput {
  sourceItemId: string;
  /** The transcript alone: its paragraphs, without the heading. */
  text: string;
  /** The source's language (a BCP 47 code); the prompt names it in full. */
  language: string;
}

export interface TranscriptTidyResult {
  text: string;
  /** Passages asked. */
  passages: number;
  /** Passages that stayed as they were: the answer failed or kept too few of the words. */
  kept: number;
}

export class TranscriptTidyService {
  public constructor(private readonly options: { ai: Pick<AiService, "runDefaultTask"> }) {}

  public async tidy(input: TranscriptTidyInput): Promise<TranscriptTidyResult> {
    if (input.text.length > transcriptTidyLimits.textMaxChars)
      throw new Error("sourcePage.transcript.tooLong");
    const passages = transcriptPassages(input.text, transcriptTidyLimits.passageMaxChars);
    if (passages.length === 0) throw new Error("sourcePage.transcript.empty");
    const tidied: string[] = new Array<string>(passages.length);
    let kept = 0;
    let next = 0;
    /** Why the calls failed, said when no passage could be tidied; a final one stops the rest. */
    let failure: string | null = null;
    let stop = false;
    const worker = async () => {
      while (next < passages.length && !stop) {
        const index = next++;
        const passage = passages[index]!;
        const answer = await this.ask(input, passage).catch((error: unknown) => {
          failure ??= tidyFailureKey(error);
          if (
            failure === "errors.ai.noCompatibleModel" ||
            failure === "sourcePage.transcript.unauthorized"
          )
            stop = true;
          return null;
        });
        const rebuilt = answer === null ? null : rebuildPassage(passage, answer);
        if (rebuilt === null) kept += 1;
        tidied[index] = rebuilt ?? passage;
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(transcriptTidyLimits.concurrency, passages.length) }, worker)
    );
    if (stop) throw new Error(failure!);
    if (kept === passages.length) throw new Error(failure ?? "sourcePage.transcript.failed");
    return { text: tidied.join("\n\n"), passages: passages.length, kept };
  }

  private async ask(input: TranscriptTidyInput, passage: string): Promise<string> {
    const execution = await this.options.ai.runDefaultTask(
      "text-generation",
      buildTranscriptTidyPrompt(passage, input.language),
      {
        stage: "transcript_tidy",
        operation: transcriptTidyOperation,
        workloadClass: "write-fast",
        priority: "P0",
        budgetClass: "interactive",
        sourceItemIds: [input.sourceItemId]
      },
      AbortSignal.timeout(transcriptTidyLimits.callTimeoutMs),
      // A tidied passage is the passage again with its punctuation: room for it and some more.
      { maxOutputTokens: Math.ceil(passage.length / 2) + 512 }
    );
    if (!execution) throw new Error("errors.ai.noCompatibleModel");
    if (typeof execution.output !== "string") throw new Error("sourcePage.transcript.failed");
    return execution.output;
  }
}

/** What a failed call tells the person: a message key of its own, the provider's refusal, or none. */
function tidyFailureKey(error: unknown): string {
  if (!(error instanceof Error)) return "sourcePage.transcript.failed";
  if (error.message.startsWith("errors.")) return error.message;
  const { status, transient } = error as Error & { status?: number; transient?: boolean };
  if (status === 401 || status === 403) return "sourcePage.transcript.unauthorized";
  if (transient) return "sourcePage.transcript.unavailable";
  return "sourcePage.transcript.failed";
}

export function buildTranscriptTidyPrompt(passage: string, language: string): string {
  return renderPrompt("transcripts.tidy", {
    source_language: language,
    transcript_passage: passage
  });
}

/**
 * The transcript in passages of whole paragraphs up to `maxChars`; a longer paragraph is cut at a
 * sentence's end, else between words.
 */
export function transcriptPassages(text: string, maxChars: number): string[] {
  const paragraphs = text
    .split(/\n\s*\n/u)
    .map((paragraph) => paragraph.replace(/\s+/gu, " ").trim())
    .filter(Boolean)
    .flatMap((paragraph) => cutParagraph(paragraph, maxChars));
  const passages: string[] = [];
  let current = "";
  for (const paragraph of paragraphs) {
    if (current && current.length + 2 + paragraph.length > maxChars) {
      passages.push(current);
      current = "";
    }
    current = current ? `${current}\n\n${paragraph}` : paragraph;
  }
  if (current) passages.push(current);
  return passages;
}

function cutParagraph(paragraph: string, maxChars: number): string[] {
  const pieces: string[] = [];
  let rest = paragraph;
  while (rest.length > maxChars) {
    const window = rest.slice(0, maxChars);
    const sentence = Math.max(...[". ", "! ", "? ", "… "].map((end) => window.lastIndexOf(end)));
    const space = window.lastIndexOf(" ");
    const cut = sentence > maxChars / 2 ? sentence + 1 : space > 0 ? space : maxChars;
    pieces.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) pieces.push(rest);
  return pieces;
}

interface Token {
  word: string;
  /** What follows the word up to the next one. */
  after: string;
}

const wordPattern = /[\p{L}\p{M}\p{N}]+/gu;
/** The marks a separator may carry; anything else the model wrote between words is dropped. */
const separatorMark = /[\s.,;:!?…"“”'‘’()[\]«»¿¡—–\-/%&]/u;

function tokens(text: string): { lead: string; tokens: Token[] } {
  const found: Token[] = [];
  let lead = "";
  let last = 0;
  for (const match of text.matchAll(wordPattern)) {
    const between = text.slice(last, match.index);
    if (found.length === 0) lead = between;
    else found[found.length - 1]!.after = between;
    found.push({ word: match[0], after: "" });
    last = match.index + match[0].length;
  }
  if (found.length > 0) found[found.length - 1]!.after = text.slice(last);
  return { lead, tokens: found };
}

const key = (word: string) => word.normalize("NFC").toLocaleLowerCase();

/** The words both sequences share, in order: index pairs (spoken, answer). */
function commonWords(spoken: readonly Token[], answer: readonly Token[]): Array<[number, number]> {
  const rows = spoken.length;
  const columns = answer.length;
  const table = new Uint16Array((rows + 1) * (columns + 1));
  const at = (row: number, column: number) => row * (columns + 1) + column;
  for (let row = rows - 1; row >= 0; row -= 1)
    for (let column = columns - 1; column >= 0; column -= 1)
      table[at(row, column)] =
        key(spoken[row]!.word) === key(answer[column]!.word)
          ? table[at(row + 1, column + 1)]! + 1
          : Math.max(table[at(row + 1, column)]!, table[at(row, column + 1)]!);
  const pairs: Array<[number, number]> = [];
  let row = 0;
  let column = 0;
  while (row < rows && column < columns) {
    if (key(spoken[row]!.word) === key(answer[column]!.word)) {
      pairs.push([row, column]);
      row += 1;
      column += 1;
    } else if (table[at(row + 1, column)]! >= table[at(row, column + 1)]!) row += 1;
    else column += 1;
  }
  return pairs;
}

function cleanSeparator(value: string): string {
  const marks = [...value].filter((char) => separatorMark.test(char)).join("");
  if (/\n[ \t]*\n/u.test(marks)) {
    const [before, ...rest] = marks.split(/\n[ \t]*\n/u);
    const after = rest.join(" ");
    return `${before!.replace(/\s+/gu, "")}\n\n${after.replace(/\s+/gu, "")}`;
  }
  return marks.replace(/\s+/gu, " ");
}

/**
 * The passage rebuilt from its spoken words with the answer's case and separators, or null when the
 * answer kept less than {@link transcriptTidyLimits.minKeptShare} of the words.
 */
export function rebuildPassage(passage: string, answer: string): string | null {
  const spoken = tokens(passage).tokens;
  const written = tokens(answer.trim());
  if (spoken.length === 0) return null;
  const pairs = commonWords(spoken, written.tokens);
  if (pairs.length < spoken.length * transcriptTidyLimits.minKeptShare) return null;
  const match = new Map(pairs);
  let text = cleanSeparator(written.lead).replace(/\s+/gu, "");
  spoken.forEach((token, index) => {
    const column = match.get(index);
    // A kept word takes the answer's case and what the answer wrote after it; a word the answer
    // changed or dropped is the spoken one, with the spoken spacing after it.
    const from = column === undefined ? token : written.tokens[column]!;
    text += from.word;
    const separator = cleanSeparator(from.after);
    text += index === spoken.length - 1 ? separator.replace(/\s+$/u, "") : separator || " ";
  });
  const tidied = text
    .split(/\n\n/u)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)
    .join("\n\n");
  return tidied || null;
}
