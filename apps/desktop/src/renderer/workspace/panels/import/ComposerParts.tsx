import { useRef, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import type { MessageKey, Translator } from "@app/i18n";

import { Button } from "../../../components/ui/button";
import { Input } from "../../../components/ui/input";
import { Kbd } from "../../../components/ui/kbd";
import { ImportTextEditor } from "./ImportTextEditor";

/** A part written by hand under a container ("Capítulos"): its title and its text. */
export interface ManualPart {
  id: string;
  title: string;
  content: string;
}

export type PartUnit = "chapters" | "articles" | "sections";

export const newPart = (): ManualPart => ({ id: crypto.randomUUID(), title: "", content: "" });

/** The parts as one text, each under its own heading (the import splits it back by heading). */
export function compileParts(parts: readonly ManualPart[]): string {
  return (
    parts
      .filter((part) => part.title.trim() || part.content.trim())
      // A part with no title yet moves as its text alone, never under a bare "#".
      .map((part) =>
        part.title.trim()
          ? `# ${part.title.trim()}\n\n${part.content.trim()}`.trim()
          : part.content.trim()
      )
      .join("\n\n")
  );
}

/** A part started needs both its title and its text; no part at all is allowed. */
export function partsReady(parts: readonly ManualPart[]): boolean {
  const started = parts.filter((part) => part.title.trim() || part.content.trim());
  return started.every((part) => part.title.trim() && part.content.trim());
}

const isTextField = (target: EventTarget | null) =>
  target instanceof HTMLElement && Boolean(target.closest("input, textarea"));

/**
 * "Capítulos" (frame 8a): the parts one by one, each with its title and its text. The trash keeps
 * removed parts in a stack: "Capítulo 2 removido. Desfazer ⌘Z" puts the last one back where it
 * was, then the one before (⌘Z on the list, outside a text field, where the text's own undo
 * stays). A removal never replaces an undo; an edit or a new part ends the stack, and the line
 * that offered it goes with it.
 */
export function PartsEditor({
  t,
  parts,
  onParts,
  unit,
  idScope
}: {
  t: Translator;
  parts: ManualPart[];
  onParts: (parts: ManualPart[]) => void;
  unit: PartUnit;
  /** The composer's id scope (`composer-ids.ts`). */
  idScope?: string;
}) {
  const [openId, setOpenId] = useState(parts[0]?.id ?? null);
  const [stack, setStack] = useState<Array<{ part: ManualPart; index: number }>>([]);
  const removed = stack.at(-1) ?? null;
  const list = useRef<HTMLOListElement>(null);
  const update = (id: string, patch: Partial<ManualPart>) => {
    setStack([]);
    onParts(parts.map((part) => (part.id === id ? { ...part, ...patch } : part)));
  };

  function remove(index: number) {
    const part = parts[index];
    if (!part) return;
    setStack((current) => [...current, { part, index }]);
    const rest = parts.filter((item) => item.id !== part.id);
    onParts(rest);
    if (openId === part.id) setOpenId(rest[Math.min(index, rest.length - 1)]?.id ?? null);
    // The trash unmounts with its row: the list keeps the focus, so ⌘Z reaches it.
    window.requestAnimationFrame(() => list.current?.focus());
  }

  function restore() {
    if (!removed) return;
    onParts(parts.toSpliced(removed.index, 0, removed.part));
    setOpenId(removed.part.id);
    setStack((current) => current.slice(0, -1));
  }

  return (
    <div className="grid gap-2">
      <ol
        ref={list}
        tabIndex={-1}
        aria-label={t("import.composer.partsLabel")}
        onKeyDown={(event) => {
          const command = event.metaKey || event.ctrlKey;
          if (command && !event.shiftKey && event.key.toLowerCase() === "z" && removed) {
            if (isTextField(event.target)) return;
            event.preventDefault();
            restore();
          }
        }}
        className="m-0 grid list-none gap-0 border-t border-border p-0 outline-none"
      >
        {parts.map((part, index) => (
          <li key={part.id} className="border-b border-border py-2">
            <div className="flex items-center gap-2">
              <span className="w-6 shrink-0 text-right text-sm tabular-nums text-secondary-foreground">
                {index + 1}
              </span>
              <Input
                aria-label={t(`import.composer.partTitle.${unit}` as MessageKey, {
                  values: { number: index + 1 }
                })}
                value={part.title}
                placeholder={t(`import.composer.partTitle.${unit}` as MessageKey, {
                  values: { number: index + 1 }
                })}
                className="h-9 font-reading text-base"
                onFocus={() => setOpenId(part.id)}
                onChange={(event) => update(part.id, { title: event.target.value })}
              />
              <Button
                variant="ghost"
                aria-label={t("import.composer.removePart", { values: { number: index + 1 } })}
                disabled={parts.length === 1}
                onClick={() => remove(index)}
              >
                <Trash2 aria-hidden="true" />
              </Button>
            </div>
            {openId === part.id ? (
              <div className="mt-2 pl-8">
                <ImportTextEditor
                  id={`${idScope ? `${idScope}-` : ""}compose-part-${part.id}`}
                  field={`compose-part-${part.id}`}
                  t={t}
                  label={t("import.composer.partText")}
                  value={part.content}
                  onChange={(value) => update(part.id, { content: value })}
                  minRows={4}
                />
              </div>
            ) : null}
          </li>
        ))}
      </ol>
      {removed ? (
        <p
          role="status"
          className="m-0 flex flex-wrap items-center gap-2 text-sm text-secondary-foreground"
        >
          <span>
            {t(`import.composer.partRemoved.${unit}` as MessageKey, {
              values: { number: removed.index + 1 }
            })}
          </span>
          <Button variant="link" size="sm" onClick={restore}>
            {t("import.catalogue.undo")}
            <Kbd>⌘Z</Kbd>
          </Button>
        </p>
      ) : null}
      <div>
        <Button
          variant="secondary"
          onClick={() => {
            const part = newPart();
            setStack([]);
            onParts([...parts, part]);
            setOpenId(part.id);
          }}
        >
          <Plus aria-hidden="true" />
          {t(`import.composer.addPart.${unit}` as MessageKey, {
            values: { number: parts.length + 1 }
          })}
        </Button>
      </div>
    </div>
  );
}
