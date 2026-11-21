import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { createTranslator, supportedLanguageCodes } from "@app/i18n";
import { normalizeTags, TagBadges, TagInput } from "./tag-input";

describe("content tags", () => {
  it("normalizes existing and pasted tags without duplicates or empty badges", () => {
    expect(
      normalizeTags([
        " Ciência ",
        "CIÊNCIA",
        "",
        "React, Typescript\nreact",
        "duas palavras",
        "café",
        "café"
      ])
    ).toEqual(["ciência", "react", "typescript", "duas palavras", "café"]);
  });

  it("renders normalized badges with accessible removal", () => {
    const t = createTranslator("pt-BR");
    const html = renderToStaticMarkup(
      <TagBadges tags={[" React ", "REACT"]} t={t} onRemove={() => {}} />
    );
    expect(html.match(/<button/g)).toHaveLength(1);
    expect(html).toContain('aria-label="Remover tag react"');
    expect(html).toContain('type="button"');
    expect(html).not.toContain("REACT");
    const single = renderToStaticMarkup(<TagBadges tags={["react"]} t={t} />);
    const multiple = renderToStaticMarkup(<TagBadges tags={["other", "react"]} t={t} />);
    expect(multiple).toContain(single);
    expect(single).not.toContain("<button");
  });

  it("draws every chip alike, outlined on tokens: a tag is told by its words, never by a hue", () => {
    const t = createTranslator("en");
    const chips = (tag: string) =>
      renderToStaticMarkup(<TagBadges tags={[tag]} t={t} />).replace(`>${tag}</span>`, "></span>");
    // The chip's markup does not depend on the tag, so no tag can land on a state colour.
    for (const tag of ["react", "erro", "danger", "ciência", "a", "very long tag name"])
      expect(chips(tag)).toBe(chips("react"));
    const html = renderToStaticMarkup(<TagBadges tags={["react", "erro"]} t={t} />);
    expect(html).toContain("border-border-strong");
    expect(html).toContain("bg-surface");
    expect(html).toContain("text-foreground");
    expect(html).not.toMatch(/\b(?:bg|text|border)-(?:danger|warning|success|info|stance|object)/u);
    expect(html).not.toMatch(/\b(?:slate|cyan|violet|emerald|amber|rose)-\d/u);
    expect(html).not.toContain("opacity");
  });

  it("gives the removal control a 20 px hit area with the outline focus", () => {
    const html = renderToStaticMarkup(
      <TagBadges tags={["react"]} t={createTranslator("en")} onRemove={() => {}} />
    );
    expect(html).toContain("size-5");
    expect(html).toContain("focus-visible:outline-accent");
  });

  it("provides localized instructions below the empty field in every locale", () => {
    for (const locale of supportedLanguageCodes) {
      const t = createTranslator(locale);
      const html = renderToStaticMarkup(
        <TagInput id="tags" value={[]} onChange={() => {}} t={t} />
      );
      expect(html).toContain('aria-describedby="tags-hint"');
      expect(html).toContain(t("tagInput.hint"));
      expect(html.indexOf('id="tags-hint"')).toBeGreaterThan(html.indexOf("<input"));
      expect(html).toContain("text-xs text-secondary-foreground");
      expect(html).not.toContain("missing:");
    }
  });

  it("has the field's look: the strong boundary and the outline focus, no ring", () => {
    const html = renderToStaticMarkup(
      <TagInput id="tags" value={[]} onChange={() => {}} t={createTranslator("en")} />
    );
    expect(html).toContain("border-border-strong");
    expect(html).toContain("focus-within:outline-2");
    expect(html).toContain("focus-within:outline-offset-2");
    expect(html).not.toContain("ring-");
    expect(html).not.toMatch(/\b(?:slate|cyan)-\d/u);
  });

  it("invalid turns the boundary to danger and keeps a caller's description after the hint", () => {
    const html = renderToStaticMarkup(
      <TagInput
        id="tags"
        value={["a"]}
        onChange={() => {}}
        t={createTranslator("en")}
        invalid
        aria-describedby="tags-error"
      />
    );
    expect(html).toContain("border-danger");
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain('aria-describedby="tags-hint tags-error"');
  });

  it("disables input and removal while unavailable, with the dashed soft look and no opacity", () => {
    const html = renderToStaticMarkup(
      <TagInput id="tags" value={["tag"]} onChange={() => {}} t={createTranslator("en")} disabled />
    );
    expect(html.match(/disabled=""/g)).toHaveLength(2);
    expect(html).toContain("border-dashed");
    expect(html).toContain("bg-soft");
    expect(html).not.toContain("opacity");
  });
});
