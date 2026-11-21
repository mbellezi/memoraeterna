import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { createTranslator, supportedLanguageCodes } from "@app/i18n";

import { AiNoteBadge } from "./AiNoteBadge";

const t = createTranslator("en");
const escaped = (text: string) => text.replaceAll("'", "&#x27;");

describe("AI provenance badge on notes", () => {
  it("marks a note that is still active from birth, in every locale, with an accessible hint", () => {
    for (const locale of supportedLanguageCodes) {
      const translate = createTranslator(locale);
      const html = renderToString(<AiNoteBadge t={translate} status="active" />);
      expect(html).toContain(translate("knowledge.notes.aiBadge"));
      expect(html).toContain(escaped(translate("knowledge.notes.aiBadgeHint")));
      expect(html).toContain('data-testid="ai-note-badge"');
      expect(translate("knowledge.notes.status.active")).not.toBe("knowledge.notes.status.active");
    }
  });

  it("does not mark notes a person approved or discarded, nor anything that is not a note", () => {
    for (const status of [
      "approved",
      "rejected",
      "archived",
      "pending_review",
      "",
      null,
      undefined
    ])
      expect(renderToString(<AiNoteBadge t={t} status={status} />)).toBe("");
  });

  it("does not mark a note a person edited: an edit keeps it active but protects it", () => {
    expect(renderToString(<AiNoteBadge t={t} status="active" humanProtected />)).toBe("");
    expect(renderToString(<AiNoteBadge t={t} status="active" humanProtected={false} />)).toContain(
      'data-testid="ai-note-badge"'
    );
    // The protected indication that replaces it exists in every locale.
    for (const locale of supportedLanguageCodes) {
      const translate = createTranslator(locale);
      expect(translate("obsidianWiki.protected")).not.toBe("obsidianWiki.protected");
    }
  });

  it("spells the provenance out on a note page, neutral and with the same hint", () => {
    for (const locale of supportedLanguageCodes) {
      const translate = createTranslator(locale);
      const html = renderToString(<AiNoteBadge t={translate} status="active" variant="full" />);
      expect(html).toContain(escaped(translate("knowledge.notes.aiBadgeLong")));
      expect(html).toContain(escaped(translate("knowledge.notes.aiBadgeHint")));
      expect(html).toContain("bg-soft");
      expect(html).not.toContain("text-accent");
    }
    expect(createTranslator("pt-BR")("knowledge.notes.aiBadgeHint")).toBe(
      "Gerada por IA. A nota já está em uso; revisá-la é opcional."
    );
    for (const status of ["approved", "pending_review"])
      expect(renderToString(<AiNoteBadge t={t} status={status} variant="full" />)).toBe("");
    expect(
      renderToString(<AiNoteBadge t={t} status="active" humanProtected variant="full" />)
    ).toBe("");
  });
});
