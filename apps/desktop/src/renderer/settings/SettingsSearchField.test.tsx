import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { createTranslator } from "@app/i18n";

import { SettingsSearchField } from "./SettingsSearch";

const t = createTranslator("pt-BR");
const noop = () => undefined;
const field = (quiet: boolean) =>
  renderToString(<SettingsSearchField t={t} value="" onChange={noop} quiet={quiet} />);

describe("the Settings search field's ring", () => {
  it("draws the shared ring around the field once the person works in it", () => {
    expect(field(false)).toContain("focus-ring-within");
  });

  it("draws no ring while the field only holds the focus Settings gave it when it opened", () => {
    const html = field(true);
    expect(html).not.toContain("focus-ring-within");
    // The field keeps its strong boundary, so it still reads as a field.
    expect(html).toContain("border-border-strong");
  });
});
