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
  const [iconEl, group] = Array.from(root.children) as HTMLElement[];
  const [kindEl, ageEl] = Array.from(group!.children) as HTMLElement[];
  return { t, root, iconEl: iconEl!, group: group!, kindEl: kindEl!, ageEl: ageEl! };
}

const has = (el: Element, ...names: string[]) => names.every((name) => el.classList.contains(name));

describe("the Inbox row header (INBOXDATE)", () => {
  it("puts the glyph outside the group that wraps, so a dropped date starts at the kind's text", () => {
    const { root, iconEl, group } = header("pt-BR", "contradiction");
    expect(has(root, "flex", "gap-1.5")).toBe(true);
    expect(root.classList.contains("flex-wrap")).toBe(false);
    expect(iconEl.tagName.toLowerCase()).toBe("svg");
    expect(group.contains(iconEl)).toBe(false);
  });

  it("lets the date wrap to its own line, with a gap that never closes", () => {
    const { group } = header("pt-BR", "contradiction");
    expect(has(group, "flex", "flex-1", "min-w-0", "flex-wrap", "gap-x-2")).toBe(true);
  });

  it("keeps the kind on one line when it fits the row, wrapping only when it alone is wider", () => {
    const { kindEl } = header("pt-BR", "contradiction");
    // An auto flex basis (its words on one line) capped at the group's width: the line breaks on
    // that size, so the date drops whenever the kind and it do not fit side by side, and the kind
    // wraps only when it alone is wider than the group. It grows into the free space.
    expect(has(kindEl, "flex-auto", "max-w-full", "min-w-0")).toBe(true);
    expect(kindEl.classList.contains("shrink-0")).toBe(false);
    expect(kindEl.className).not.toMatch(
      /\b(min-w-min|truncate|overflow-hidden|break-all|absolute)\b/u
    );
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
