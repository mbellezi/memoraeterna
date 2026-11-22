import {
  useCallback,
  useLayoutEffect,
  useRef,
  type ClipboardEvent,
  type KeyboardEvent,
  type RefObject
} from "react";
import type { Translator } from "@app/i18n";

import {
  blockEdit,
  continuationEdit,
  editorKeyOf,
  linkEdit,
  prefixEdit,
  wrapEdit,
  type TextEdit
} from "./editor-keys";
import { editorInsertion } from "./insertion";
import { htmlToMarkdown, pastePlan, type PasteOrigin } from "./paste-converter";

/** What a paste did, for the composer's status line ("Colado com formatação" and its way back). */
export type PasteReport =
  | { kind: "converted"; origin: PasteOrigin; start: number; markdown: string; plain: string }
  | { kind: "plainLarge"; start: number; plain: string; html: string };

/** The toolbar's actions and the keys, as named actions over the field's current selection. */
export type EditorAction =
  | "heading1"
  | "heading2"
  | "bold"
  | "italic"
  | "strikethrough"
  | "link"
  | "list"
  | "orderedList"
  | "checklist"
  | "quote"
  | "code"
  | "codeBlock"
  | "rule";

export interface EditorKeys {
  onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
  onPaste: (event: ClipboardEvent<HTMLTextAreaElement>) => void;
  /** A toolbar action on the current selection, through the insertion helper. */
  run: (action: EditorAction) => void;
  /**
   * Replaces `expected` at `start` with `text` when the field still holds it there ("Colar como
   * texto simples", "Converter formatação"); false when the text moved on since.
   */
  replace: (start: number, expected: string, text: string) => boolean;
}

/**
 * The Markdown editor's keys (D46 "Keyboard"), for every editor that mounts it: ⌘B, ⌘I and ⌘⇧K
 * wrap the selection, Enter continues a list, a checklist, a numbered list or a quote (and ends it
 * on an empty item), ⌘⇧V pastes plain text, and none of them acts during an IME composition. Tab is
 * left alone, so it leaves the field. Every edit goes through the one insertion helper, so ⌘Z
 * undoes it. With `convertPaste`, a clipboard's HTML is converted to Markdown (or, above the size
 * it converts while typing, pasted as plain text) and `onPasted` says what happened.
 */
export function useEditorKeys({
  area,
  t,
  value,
  onChange,
  readOnly = false,
  convertPaste = false,
  onPasted
}: {
  area: RefObject<HTMLTextAreaElement | null>;
  t: Translator;
  /** The editor's value as the component holds it (the offsets of every edit are in it). */
  value: string;
  onChange: (value: string) => void;
  readOnly?: boolean;
  convertPaste?: boolean;
  onPasted?: (report: PasteReport) => void;
}): EditorKeys {
  const change = useRef(onChange);
  const pasted = useRef(onPasted);
  const current = useRef(value);
  useLayoutEffect(() => {
    change.current = onChange;
    pasted.current = onPasted;
    current.current = value;
  });

  const apply = useCallback(
    (build: (value: string, start: number, end: number) => TextEdit | null): boolean => {
      const field = area.current;
      if (!field || readOnly) return false;
      const edit = build(current.current, field.selectionStart, field.selectionEnd);
      if (!edit) return false;
      editorInsertion.apply(field, edit, (next) => change.current(next), current.current);
      return true;
    },
    [area, readOnly]
  );

  const run = useCallback(
    (action: EditorAction) => {
      const text = t("markdown.placeholders.text");
      const item = t("markdown.placeholders.listItem");
      apply((value, start, end) => {
        switch (action) {
          case "heading1":
            return prefixEdit(value, start, end, "# ", t("markdown.placeholders.heading"));
          case "heading2":
            return prefixEdit(value, start, end, "## ", t("markdown.placeholders.heading"));
          case "bold":
            return wrapEdit(value, start, end, "**", "**", text);
          case "italic":
            return wrapEdit(value, start, end, "_", "_", text);
          case "strikethrough":
            return wrapEdit(value, start, end, "~~", "~~", text);
          case "link":
            return linkEdit(value, start, end, t("markdown.placeholders.link"));
          case "list":
            return prefixEdit(value, start, end, "- ", item);
          case "orderedList":
            return prefixEdit(value, start, end, "1. ", item);
          case "checklist":
            return prefixEdit(value, start, end, "- [ ] ", item);
          case "quote":
            return prefixEdit(value, start, end, "> ", t("markdown.placeholders.quote"));
          case "code":
            return wrapEdit(value, start, end, "`", "`", t("markdown.placeholders.code"));
          case "codeBlock":
            return blockEdit(
              value,
              start,
              end,
              `\`\`\`\n${t("markdown.placeholders.codeBlock")}\n\`\`\``
            );
          case "rule":
            return blockEdit(value, start, end, "---");
        }
      });
    },
    [apply, t]
  );

  const insertPlain = useCallback(
    (plain: string) => apply((_value, start, end) => ({ start, end, text: plain })),
    [apply]
  );

  const onKeyDown = useCallback(
    (event: KeyboardEvent<HTMLTextAreaElement>) => {
      // An IME composition owns its keys: Enter there picks a candidate.
      if (event.nativeEvent.isComposing || event.keyCode === 229 || readOnly) return;
      const key = editorKeyOf(event);
      if (key === "plainPaste") {
        event.preventDefault();
        void globalThis.navigator?.clipboard
          ?.readText()
          .then((plain) => plain && insertPlain(plain))
          .catch(() => undefined);
        return;
      }
      if (key) {
        event.preventDefault();
        run(key);
        return;
      }
      if (
        event.key === "Enter" &&
        !event.shiftKey &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        apply(continuationEdit)
      )
        event.preventDefault();
    },
    [apply, insertPlain, readOnly, run]
  );

  const onPaste = useCallback(
    (event: ClipboardEvent<HTMLTextAreaElement>) => {
      if (!convertPaste || readOnly) return;
      const html = event.clipboardData.getData("text/html");
      const plain = event.clipboardData.getData("text/plain");
      const plan = pastePlan(html);
      if (plan.kind === "plain") return;
      const start = area.current?.selectionStart ?? 0;
      if (plan.kind === "large") {
        event.preventDefault();
        if (insertPlain(plain)) pasted.current?.({ kind: "plainLarge", start, plain, html });
        return;
      }
      let converted: ReturnType<typeof htmlToMarkdown> = null;
      try {
        converted = htmlToMarkdown(html);
      } catch {
        converted = null;
      }
      // Nothing worth keeping came out (or the HTML could not be read): the browser pastes the text.
      if (!converted) return;
      event.preventDefault();
      const markdown = converted.markdown;
      if (insertPlain(markdown))
        pasted.current?.({ kind: "converted", origin: converted.origin, start, markdown, plain });
    },
    [area, convertPaste, insertPlain, readOnly]
  );

  const replace = useCallback(
    (start: number, expected: string, text: string) => {
      const field = area.current;
      if (!field || current.current.slice(start, start + expected.length) !== expected)
        return false;
      editorInsertion.apply(
        field,
        { start, end: start + expected.length, text },
        (next) => change.current(next),
        current.current
      );
      return true;
    },
    [area]
  );

  return { onKeyDown, onPaste, run, replace };
}
