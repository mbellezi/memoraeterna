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

  const details = () => dom.host.querySelector("details")!;
  /** The browser's own toggle: the element's state changes, then `toggle` fires. */
  async function nativeToggle(open: boolean) {
    await dom.act(() => {
      if (open) details().setAttribute("open", "");
      else details().removeAttribute("open");
      Object.defineProperty(details(), "open", { value: open, configurable: true });
      details().dispatchEvent(new dom.window.Event("toggle"));
    });
  }

  it("reports a native toggle nobody asked for (find-in-page, an uncontrolled press)", async () => {
    const onOpenChange = vi.fn();
    await dom.render(
      <Disclosure summary="Detalhes" onOpenChange={onOpenChange}>
        x
      </Disclosure>
    );
    await nativeToggle(true);
    expect(onOpenChange).toHaveBeenLastCalledWith(true);
    await nativeToggle(false);
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
    expect(onOpenChange).toHaveBeenCalledTimes(2);
  });

  it("does not report the opening state of its first render", async () => {
    const onOpenChange = vi.fn();
    await dom.render(
      <Disclosure summary="Detalhes" defaultOpen onOpenChange={onOpenChange}>
        x
      </Disclosure>
    );
    await nativeToggle(true);
    await dom.dispose();
    dom = createTestDom();
    await dom.render(
      <Disclosure summary="Detalhes" open onOpenChange={onOpenChange}>
        x
      </Disclosure>
    );
    await nativeToggle(true);
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("controlled, turns a press on the summary into a request and stays as the parent holds it", async () => {
    const onOpenChange = vi.fn();
    await dom.render(
      <Disclosure summary="Mais opções" open={false} onOpenChange={onOpenChange}>
        x
      </Disclosure>
    );
    const summary = dom.host.querySelector("summary")!;
    const click = new dom.window.Event("click", { bubbles: true, cancelable: true });
    await dom.act(() => {
      summary.dispatchEvent(click);
    });
    // The browser opens a details only when the summary's click is not cancelled.
    expect(click.defaultPrevented).toBe(true);
    expect(onOpenChange).toHaveBeenCalledTimes(1);
    expect(onOpenChange).toHaveBeenCalledWith(true);
    expect(details().hasAttribute("open")).toBe(false);
  });

  it("controlled, follows the parent and reports find-in-page's opening once", async () => {
    const onOpenChange = vi.fn();
    await dom.render(
      <Disclosure summary="Mais opções" open={false} onOpenChange={onOpenChange}>
        x
      </Disclosure>
    );
    await dom.render(
      <Disclosure summary="Mais opções" open onOpenChange={onOpenChange}>
        x
      </Disclosure>
    );
    expect(details().hasAttribute("open")).toBe(true);
    // The parent's own change fires the native toggle: it is not echoed back.
    await nativeToggle(true);
    expect(onOpenChange).not.toHaveBeenCalled();
    await dom.render(
      <Disclosure summary="Mais opções" open={false} onOpenChange={onOpenChange}>
        x
      </Disclosure>
    );
    await nativeToggle(true);
    expect(onOpenChange).toHaveBeenCalledTimes(1);
    expect(onOpenChange).toHaveBeenCalledWith(true);
  });
});
