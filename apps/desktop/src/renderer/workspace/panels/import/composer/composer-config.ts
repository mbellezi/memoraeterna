/**
 * The composer's numbers (D46, spec 3.13), in one typed place: the rules say what must hold, these
 * say how much. Each one is marked *(cal.)* in the spec and may be retuned without a rule change.
 */
export const composerConfig = {
  /** The draft is written this long after the last change, and at once when the composer closes. */
  draftDebounceMs: 500,
  /**
   * The draft keeps at most this much text (the text and the parts together, in UTF-16 units): above
   * it nothing is written, the older draft is removed and the status row says the draft is not kept.
   */
  draftMaxTextChars: 1024 * 1024,
  /** An HTML clipboard larger than this goes in as plain text, with "Converter formatação". */
  plainPasteHtmlBytes: 512 * 1024,
  /** "Repetir da anterior" leaves its row in this long (no motion under reduced motion). */
  repeatCollapseMs: 120,
  /** The cost line and the word count follow the text this long after the last keystroke. */
  textSettleMs: 400,
  /** The live title is at most this long (the suggested title's own cap). */
  titleMaxLength: 160
} as const;
