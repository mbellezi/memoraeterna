import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { createTranslator } from "@app/i18n";

import { FullWindow, FullWindowButton } from "./full-window";

const pt = createTranslator("pt-BR", { missingKeyBehavior: "throw" });

describe("the full-window layer rendered by a server (no document)", () => {
  it("draws the chart in place, closed, with the maximize button named in the locale", () => {
    const html = renderToStaticMarkup(
      <FullWindow t={pt} open={false} onOpenChange={() => undefined} title="Título">
        <FullWindowButton t={pt} open={false} onClick={() => undefined} />
      </FullWindow>
    );
    expect(html).toContain('aria-label="Ocupar a janela inteira"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain('role="dialog"');
  });

  it("names the same button for the way back when the layer is open", () => {
    const html = renderToStaticMarkup(<FullWindowButton t={pt} open onClick={() => undefined} />);
    expect(html).toContain('aria-label="Voltar ao tamanho normal"');
    expect(html).toContain("(Esc)");
  });
});
