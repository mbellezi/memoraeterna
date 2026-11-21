// A real DOM for the toggle event; keep this import first.
import { createTestDom, type TestDom } from "../../workspace/test-dom";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Disclosure } from "./disclosure";

describe("disclosure markup", () => {
  it("is a native details whose summary names it, closed by default", () => {
    const html = renderToStaticMarkup(
      <Disclosure summary="Mais opções" meta="2 alterados">
        <p>Conteúdo</p>
      </Disclosure>
    );
    expect(html).toMatch(/^<details class="group min-w-0"><summary/u);
    expect(html).toMatch(/<summary[^>]*>.*Mais opções.*2 alterados.*<\/summary>/u);
    expect(html).toContain("<p>Conteúdo</p>");
    expect(html).not.toMatch(/<details[^>]*\sopen=""/u);
  });

  it("opens on first render with defaultOpen, or as the caller holds it", () => {
    expect(
      renderToStaticMarkup(
        <Disclosure summary="Detalhes" defaultOpen>
          x
        </Disclosure>
      )
    ).toMatch(/<details[^>]*\sopen=""/u);
    expect(
      renderToStaticMarkup(
        <Disclosure summary="Detalhes" open>
          x
        </Disclosure>
      )
    ).toMatch(/<details[^>]*\sopen=""/u);
    expect(
      renderToStaticMarkup(
        <Disclosure summary="Detalhes" open={false} defaultOpen>
          x
        </Disclosure>
      )
    ).not.toMatch(/<details[^>]*\sopen=""/u);
  });

  it("hides the native marker for a chevron that turns when open, and keeps the focus ring outside", () => {
    const html = renderToStaticMarkup(<Disclosure summary="Detalhes">x</Disclosure>);
    expect(html).toContain("[&amp;::-webkit-details-marker]:hidden");
    expect(html).toContain("list-none");
    expect(html).toContain("group-open:rotate-90");
    expect(html).toMatch(/<svg[^>]*aria-hidden="true"/u);
    expect(html).toContain("focus-visible:outline-offset-2");
    expect(html).toContain("focus-visible:outline-accent");
    expect(html).not.toMatch(/#[0-9a-f]{3,6}\b|\b(?:slate|gray|cyan|teal|red|rose)-\d|text-\[/u);
  });
});

describe("disclosure behaviour", () => {
  let dom: TestDom;
  beforeEach(() => {
    dom = createTestDom();
  });
  afterEach(async () => {
    await dom.dispose();
  });

  it("reports the native toggle (Enter, Space or a click on the summary) as open or closed", async () => {
    const onOpenChange = vi.fn();
    await dom.render(
      <Disclosure summary="Detalhes" onOpenChange={onOpenChange}>
        x
      </Disclosure>
    );
    const details = dom.host.querySelector("details")!;
    await dom.act(() => {
      Object.defineProperty(details, "open", { value: true, configurable: true });
      details.dispatchEvent(new dom.window.Event("toggle"));
    });
    expect(onOpenChange).toHaveBeenLastCalledWith(true);
    await dom.act(() => {
      Object.defineProperty(details, "open", { value: false, configurable: true });
      details.dispatchEvent(new dom.window.Event("toggle"));
    });
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
  });
});
