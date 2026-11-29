/**
 * A video's transcript in its source's text (F7): the paragraphs under its `## Transcript` heading,
 * up to the next second-level heading or the end. The import and the extension write it so.
 */
export interface TranscriptSection {
  /** Where the paragraphs start in the text (after the heading's line). */
  start: number;
  /** Where they end. */
  end: number;
  /** The paragraphs, trimmed. */
  body: string;
}

export function transcriptSection(markdown: string | null): TranscriptSection | null {
  if (!markdown) return null;
  const heading = /^## Transcript[ \t]*$/mu.exec(markdown);
  if (!heading) return null;
  const start = heading.index + heading[0].length;
  const next = /^## /mu.exec(markdown.slice(start));
  const end = next ? start + next.index : markdown.length;
  const body = markdown.slice(start, end).trim();
  return body ? { start, end, body } : null;
}

/** The text with its transcript's paragraphs replaced by `body`, the spacing around them kept. */
export function withTranscript(markdown: string, section: TranscriptSection, body: string): string {
  const rest = markdown.slice(section.end);
  const tail = rest ? `\n\n${rest.trimStart()}` : markdown.endsWith("\n") ? "\n" : "";
  return `${markdown.slice(0, section.start)}\n\n${body.trim()}${tail}`;
}
