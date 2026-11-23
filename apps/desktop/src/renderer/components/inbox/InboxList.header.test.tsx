import { parseHTML } from "linkedom";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { inboxKinds } from "@app/domain";
import { createTranslator, supportedLanguageCodes } from "@app/i18n";

import { item } from "./inbox-fixtures";
import { ageText, kindWords } from "./inbox-model";
import { InboxItemHeader } from "./InboxList";

// An age of 31 days: every locale reads it as its longest label ("last month", "mês passado").
const now = Date.UTC(2026, 10, 23, 12, 0, 0);
const lastMonth = new Date(now - 31 * 24 * 3_600_000).toISOString();

function header(
  language: (typeof supportedLanguageCodes)[number],
  kind: (typeof inboxKinds)[number]
) {
  const t = createTranslator(language);
  const html = renderToString(
    <InboxItemHeader t={t} item={item(kind, { at: lastMonth })} now={now} />
  );
  const root = parseHTML(`<body>${html}</body>`).document.querySelector(
    "[data-inbox-item-header]"
  ) as HTMLElement;
  const [kindEl, ageEl] = Array.from(root.children) as HTMLElement[];
  return { t, root, kindEl: kindEl!, ageEl: ageEl! };
}

const has = (el: Element, ...names: string[]) => names.every((name) => el.classList.contains(name));

describe("the Inbox row header (INBOXDATE)", () => {
  it("lets the date wrap to its own line, with a gap that never closes", () => {
    const { root } = header("pt-BR", "contradiction");
    expect(has(root, "flex", "flex-wrap", "gap-x-2")).toBe(true);
  });

  it("keeps the kind wrapping at word boundaries, floored at its longest word", () => {
    const { kindEl } = header("pt-BR", "contradiction");
    // A zero flex basis with a min-content floor: the kind grows into the line's free space, wraps
    // between words, and a one-word kind is never narrower than itself (so it cannot run under the date).
    expect(has(kindEl, "flex-1", "min-w-min")).toBe(true);
    expect(kindEl.classList.contains("shrink-0")).toBe(false);
    expect(kindEl.className).not.toMatch(/\b(truncate|overflow-hidden|break-all|absolute)\b/u);
  });

  it("never cuts, hides or positions the date over the kind", () => {
    const { ageEl } = header("pt-BR", "contradiction");
    expect(has(ageEl, "shrink-0", "whitespace-nowrap")).toBe(true);
    expect(ageEl.className).not.toMatch(
      /\b(truncate|overflow-hidden|text-ellipsis|absolute|ml-auto|opacity-\d+)\b/u
    );
    expect(ageEl.textContent).toBe(ageText(createTranslator("pt-BR"), lastMonth, now));
  });

  it("says the kind and the whole date in every locale and for every kind", () => {
    for (const language of supportedLanguageCodes) {
      for (const kind of inboxKinds) {
        const { t, kindEl, ageEl } = header(language, kind);
        expect(kindEl.textContent).toBe(t(kindWords[kind]));
        expect(ageEl.textContent).toBe(ageText(t, lastMonth, now));
        expect(ageEl.textContent?.length).toBeGreaterThan(0);
      }
    }
  });
});
