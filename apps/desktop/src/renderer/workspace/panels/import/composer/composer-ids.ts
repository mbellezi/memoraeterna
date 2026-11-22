import { useId } from "react";

/**
 * One composer's element ids and lookups (D47: two composers are the normal case, a part composer
 * beside the note composer, or two books' side by side). Every id a composer writes is scoped by
 * `useId`, so a label, `aria-labelledby` and `aria-describedby` point at its own elements; every
 * focus goes through the composer's own root and a `data-field` name, never through the page's
 * `document.getElementById`, which would find the first composer's field.
 */

/** The composer's scope: `useId` with only the characters an id and a selector keep as they are. */
export function useComposerScope(): string {
  return useId().replace(/[^A-Za-z0-9_-]/gu, "") || "composer";
}

/** The scoped id of a field or a label in the composer `scope`. */
export function scopedId(scope: string, name: string): string {
  return `${scope}-${name}`;
}

const focusable = "input, textarea, select, button, [tabindex]";

/**
 * The element named `name` (`data-field`) inside `root`, or the first focusable element inside it
 * when the name marks a box (a select or a tag field draws its own control). Null when absent.
 */
export function fieldIn(root: ParentNode | null | undefined, name: string): HTMLElement | null {
  const box = root?.querySelector<HTMLElement>(`[data-field="${name}"]`) ?? null;
  if (!box || box.matches(focusable)) return box;
  return box.querySelector<HTMLElement>(focusable) ?? box;
}

/** The page a composer is drawn in (its sheet and footer included), from any element of it. */
export function composerPage(element: Element | null): ParentNode | null {
  return element?.closest("[data-import-page]") ?? element;
}
