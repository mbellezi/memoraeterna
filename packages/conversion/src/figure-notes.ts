import { sha256 } from "./markdown-normalizer.js";
import type {
  ConversionInput,
  ConversionProgressListener,
  FigureNoteRecord,
  KeptCrop,
  MarkdownConversionResult
} from "./types.js";

/**
 * Figure notes (F7, the owner's request of 12-10): a kept picture's link is followed by a block that
 * says in words what the picture holds, so the text that is searched, embedded and read by a model
 * carries it. Where a route reads images (a remote writer), the block is an AI description of the
 * picture; elsewhere, or when the description fails, it is the text Docling read inside the picture.
 * Both are Obsidian callouts, titled in the content language:
 *
 *     ![](memora-asset:<id>)
 *
 *     > [!figure-description] <title>
 *     > <description>
 *
 * `[!figure-text]` marks the read text. The reader shows each with its own label.
 */
export const figureNoteKinds = {
  description: "figure-description",
  text: "figure-text"
} as const;

/** A figure note block's first line; group 1 is its kind, group 2 its title. */
export const figureNoteHeadPattern = /^> \[!(figure-description|figure-text)\][ \t]*(.*)$/u;

export interface FigureToDescribe {
  imagePath: string;
  /** The figure classifier's first class (`flow_chart`, `bar_chart`…), when it ran. */
  label: string | null;
  caption: string;
  /** The text read inside the picture, one piece per line. */
  text: string;
}

/** One picture's description: its text, or why there is none. */
export type FigureDescription =
  | { kind: "description"; text: string }
  /** This picture could not be described; it keeps its read text. */
  | { kind: "failed" }
  /** The route stopped answering for good: the pictures not described yet keep their read text. */
  | { kind: "unavailable" };

/**
 * Describes the pictures of a conversion. `begin` gives the block titles in the content language
 * and, when a route reads images now, the describer and its limits (`describe` null: every picture
 * keeps its read text).
 */
export interface FigureDescriber {
  begin(input: ConversionInput): Promise<{
    titles: { description: string; text: string };
    describe:
      ((figure: FigureToDescribe, signal?: AbortSignal) => Promise<FigureDescription>) | null;
    /** The model that writes the descriptions, recorded with each kept picture. */
    writer: { provider: string; modelId: string; operation: string } | null;
    /** The most pictures described in one conversion; the rest keep their read text. */
    limit: number;
    concurrency: number;
    /** The longest description and read text the markdown takes, in characters. */
    maxDescriptionChars: number;
    maxTextChars: number;
  }>;
}

export type FigureDescribing = Awaited<ReturnType<FigureDescriber["begin"]>>;

/** A picture's block: its kind and its text, already cleaned. */
export interface FigureNote {
  kind: keyof typeof figureNoteKinds;
  text: string;
}

/**
 * Text fit for a note block: no crop link or HTML comment (a model must never link another crop),
 * paragraphs kept, other whitespace collapsed, cut at a word before `maxChars`.
 */
export function cleanFigureText(value: string, maxChars: number): string {
  const paragraphs = value
    // Plain prose only: an image or link keeps its words, never its target.
    .replace(/!?\[([^\]\n]*)\]\([^)\n]*\)/gu, "$1")
    .replace(/memora-asset:/giu, "")
    .replace(/<!--|-->/gu, "")
    .split(/\n\s*\n/u)
    .map((paragraph) => paragraph.replace(/\s+/gu, " ").trim())
    .filter(Boolean);
  let text = paragraphs.join("\n\n");
  if (text.length > maxChars) {
    const cut = text.slice(0, maxChars);
    const space = cut.lastIndexOf(" ");
    text = `${(space > maxChars / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
  }
  return text;
}

/** A picture's read text as one line: its pieces, each once, separated by a middle dot. */
export function readTextLine(text: string, maxChars: number): string {
  const pieces = [
    ...new Set(
      text
        .split("\n")
        .map((piece) => piece.trim())
        .filter(Boolean)
    )
  ];
  return cleanFigureText(pieces.join(" · "), maxChars);
}

/** The callout a picture's note becomes, without the blank line before it. */
export function figureNoteBlock(note: FigureNote, title: string): string {
  const head = `> [!${figureNoteKinds[note.kind]}] ${title.replace(/\s+/gu, " ").trim()}`.trimEnd();
  const body = note.text
    .split("\n\n")
    .map((paragraph) => `> ${paragraph}`)
    .join("\n>\n");
  return `${head}\n${body}`;
}

/**
 * Each kept picture's note: its description where the describer wrote one, else its read text,
 * else none. Pictures are described a few at a time, up to the limit, in the order they were kept.
 * A picture in `reused` (the same picture a reconverted source already describes) keeps that
 * description as it is and is never sent to the describer.
 */
export async function describeFigures(
  crops: readonly KeptCrop[],
  describing: FigureDescribing,
  signal?: AbortSignal,
  onProgress?: ConversionProgressListener,
  reused: ReadonlyMap<string, FigureNote> = new Map()
): Promise<Map<string, FigureNote>> {
  const notes = new Map<string, FigureNote>();
  const pictures = crops.filter((crop) => crop.kind === "picture");
  for (const picture of pictures) {
    const earlier = reused.get(picture.assetId);
    if (earlier) {
      notes.set(picture.assetId, earlier);
      continue;
    }
    const text = readTextLine(picture.text, describing.maxTextChars);
    if (text) notes.set(picture.assetId, { kind: "text", text });
  }
  const describe = describing.describe;
  if (!describe || describing.limit <= 0 || pictures.length === 0) return notes;
  const queue = pictures
    .slice(0, describing.limit)
    .filter((picture) => !reused.has(picture.assetId));
  if (queue.length === 0) return notes;
  let stopped = false;
  const report = () => {
    try {
      onProgress?.({ stage: "describing_figures", progress: 0.99 });
    } catch {
      // Progress is best-effort.
    }
  };
  report();
  const worker = async () => {
    while (!stopped) {
      const picture = queue.shift();
      if (!picture) return;
      if (signal?.aborted) throw new DOMException("Conversion canceled.", "AbortError");
      let answer: FigureDescription;
      try {
        answer = await describe(
          {
            imagePath: picture.imagePath,
            label: picture.label,
            caption: picture.caption,
            text: picture.text
          },
          signal
        );
      } catch (error) {
        // A cancel ends the conversion; any other failure leaves this picture its read text.
        if (signal?.aborted) throw error;
        answer = { kind: "failed" };
      }
      if (answer.kind === "unavailable") stopped = true;
      else if (answer.kind === "description") {
        const text = cleanFigureText(answer.text, describing.maxDescriptionChars);
        if (text) notes.set(picture.assetId, { kind: "description", text });
      }
      report();
    }
  };
  await Promise.all(
    Array.from({ length: Math.max(1, Math.min(describing.concurrency, queue.length)) }, () =>
      worker()
    )
  );
  return notes;
}

/** The kept crops with what each picture's block is, for the asset rows. */
export function withNoteRecords(
  crops: readonly KeptCrop[],
  notes: ReadonlyMap<string, FigureNote>,
  writer: FigureDescribing["writer"]
): KeptCrop[] {
  return crops.map((crop) => {
    const note = notes.get(crop.assetId);
    if (!note) return crop;
    const record: FigureNoteRecord =
      note.kind === "description" && writer ? { kind: "description", ...writer } : { kind: "text" };
    return { ...crop, note: record };
  });
}

/**
 * The markdown with each picture's note after the paragraph that holds its link (a PDF picture's
 * link is a paragraph of its own; a web picture's may sit in one), a blank line before and after.
 * A picture whose link is not in the text gets no note.
 */
export function insertFigureNotes(
  markdown: string,
  notes: ReadonlyMap<string, FigureNote>,
  titles: FigureDescribing["titles"]
): string {
  let text = markdown;
  for (const [assetId, note] of notes) {
    const at = text.indexOf(`](memora-asset:${assetId})`);
    if (at < 0) continue;
    const paragraphEnd = text.indexOf("\n\n", at);
    const end = paragraphEnd < 0 ? text.length : paragraphEnd;
    const block = figureNoteBlock(note, titles[note.kind]);
    const rest = text.slice(end).replace(/^\s+/u, "");
    text = `${text.slice(0, end).trimEnd()}\n\n${block}${rest ? `\n\n${rest}` : "\n"}`;
  }
  return text;
}

/** The conversion with its pictures' notes (see `insertFigureNotes`) and its hash again. */
export function withFigureNotes(
  result: MarkdownConversionResult,
  notes: ReadonlyMap<string, FigureNote>,
  titles: FigureDescribing["titles"]
): MarkdownConversionResult {
  if (notes.size === 0) return result;
  const markdown = insertFigureNotes(result.markdown, notes, titles);
  if (markdown === result.markdown) return result;
  return { ...result, markdown, contentHash: sha256(markdown) };
}
