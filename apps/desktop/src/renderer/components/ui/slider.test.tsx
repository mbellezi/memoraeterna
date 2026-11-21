import { createTestDom, type TestDom } from "../../workspace/test-dom";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Slider, sliderFill } from "./slider";

const noop = () => undefined;

describe("slider fill", () => {
  it("is the share of the range, clamped", () => {
    expect(sliderFill(5, 0, 10)).toBe(50);
    expect(sliderFill(-5, 0, 10)).toBe(0);
    expect(sliderFill(50, 0, 10)).toBe(100);
    expect(sliderFill(3, 3, 3)).toBe(0);
  });
});

describe("slider markup", () => {
  it("is a range input with its bounds, its value and the value in words, in the box and spoken", () => {
    const html = renderToStaticMarkup(
      <Slider
        id="t"
        aria-label="Limiar"
        value={0.35}
        min={0}
        max={1}
        step={0.05}
        onValueChange={noop}
        format={(value) => `${Math.round(value * 100)} %`}
      />
    );
    expect(html).toContain('type="range"');
    expect(html).toContain('min="0"');
    expect(html).toContain('max="1"');
    expect(html).toContain('step="0.05"');
    expect(html).toContain('value="0.35"');
    expect(html).toContain('aria-valuetext="35 %"');
    expect(html).toContain('aria-label="Limiar"');
    expect(html).toMatch(/<output for="t"[^>]*>35 %<\/output>/u);
    expect(html).toContain("--slider-fill:35%");
  });

  it("draws the fill in the accent and the track on the soft surface, with the focus ring on the thumb", () => {
    const html = renderToStaticMarkup(
      <Slider aria-label="x" value={2} min={0} max={4} onValueChange={noop} />
    );
    expect(html).toContain("--slider-on:var(--accent)");
    expect(html).toContain("var(--surface-soft)");
    expect(html).toContain("0_0_0_5px_var(--accent)");
    expect(html).not.toContain("opacity");
  });

  it("disabled has no opacity: the fill and the thumb turn neutral, the cursor says so, the words are secondary", () => {
    const html = renderToStaticMarkup(
      <Slider aria-label="x" value={2} min={0} max={4} onValueChange={noop} disabled />
    );
    expect(html).toContain('disabled=""');
    expect(html).toContain("disabled:[--slider-on:var(--border-strong)]");
    expect(html).toContain("cursor-not-allowed");
    expect(html).toMatch(/<output[^>]*text-secondary-foreground/u);
    expect(html).not.toContain("opacity");
  });
});

describe("slider behaviour", () => {
  let dom: TestDom;
  beforeEach(() => {
    dom = createTestDom();
  });
  afterEach(async () => {
    await dom.dispose();
  });

  const input = () => dom.host.querySelector<HTMLInputElement>("input")!;
  const handlers = () => {
    const key = Object.keys(input()).find((name) => name.startsWith("__reactProps$"))!;
    return (input() as unknown as Record<string, Record<string, (event: unknown) => void>>)[key]!;
  };
  const at = (value: string) => ({ currentTarget: { value } });

  it("reports every move, and commits once on release when the value changed", async () => {
    const onValueChange = vi.fn();
    const onValueCommit = vi.fn();
    await dom.render(
      <Slider
        aria-label="x"
        value={2}
        min={0}
        max={4}
        onValueChange={onValueChange}
        onValueCommit={onValueCommit}
      />
    );
    await dom.act(() => handlers().onChange!(at("3")));
    expect(onValueChange).toHaveBeenCalledWith(3);
    expect(onValueCommit).not.toHaveBeenCalled();
    await dom.act(() => handlers().onPointerUp!(at("3")));
    expect(onValueCommit).toHaveBeenCalledWith(3);
    // Released again with the same value, then leaving: nothing new to save.
    await dom.act(() => handlers().onKeyUp!(at("3")));
    await dom.act(() => handlers().onBlur!(at("3")));
    expect(onValueCommit).toHaveBeenCalledTimes(1);
  });

  it("does not commit a value that never moved", async () => {
    const onValueCommit = vi.fn();
    await dom.render(
      <Slider
        aria-label="x"
        value={2}
        min={0}
        max={4}
        onValueChange={noop}
        onValueCommit={onValueCommit}
      />
    );
    await dom.act(() => handlers().onBlur!(at("2")));
    expect(onValueCommit).not.toHaveBeenCalled();
  });

  const slider = (value: number, onValueCommit: (value: number) => void) => (
    <Slider
      aria-label="x"
      value={value}
      min={0}
      max={10}
      onValueChange={noop}
      onValueCommit={onValueCommit}
    />
  );

  it("commits once on a keyboard change (the key up) and once more on a blur after a further change", async () => {
    const onValueCommit = vi.fn();
    await dom.render(slider(2, onValueCommit));
    await dom.act(() => handlers().onChange!(at("3")));
    await dom.render(slider(3, onValueCommit));
    await dom.act(() => handlers().onKeyUp!(at("3")));
    expect(onValueCommit).toHaveBeenCalledTimes(1);
    expect(onValueCommit).toHaveBeenLastCalledWith(3);
    await dom.act(() => handlers().onChange!(at("4")));
    await dom.render(slider(4, onValueCommit));
    await dom.act(() => handlers().onBlur!(at("4")));
    expect(onValueCommit).toHaveBeenCalledTimes(2);
    expect(onValueCommit).toHaveBeenLastCalledWith(4);
    await dom.act(() => handlers().onBlur!(at("4")));
    expect(onValueCommit).toHaveBeenCalledTimes(2);
  });

  it("commits nothing after the value changed from outside: a reset or a load is not the person's move", async () => {
    const onValueCommit = vi.fn();
    await dom.render(slider(2, onValueCommit));
    // The parent loads another value; the person only focuses the slider and leaves it.
    await dom.render(slider(7, onValueCommit));
    await dom.act(() => handlers().onKeyUp!(at("7")));
    await dom.act(() => handlers().onBlur!(at("7")));
    expect(onValueCommit).not.toHaveBeenCalled();
    // A move after the load is committed as usual.
    await dom.act(() => handlers().onChange!(at("8")));
    await dom.render(slider(8, onValueCommit));
    await dom.act(() => handlers().onPointerUp!(at("8")));
    expect(onValueCommit).toHaveBeenCalledTimes(1);
    expect(onValueCommit).toHaveBeenLastCalledWith(8);
    // A reset after a commit is again outside.
    await dom.render(slider(2, onValueCommit));
    await dom.act(() => handlers().onBlur!(at("2")));
    expect(onValueCommit).toHaveBeenCalledTimes(1);
  });

  it("formats by default in the interface language (<html lang>), not the system's", () => {
    const root = dom.document.documentElement;
    const before = root.lang;
    try {
      root.lang = "pt-BR";
      const html = renderToStaticMarkup(
        <Slider aria-label="x" value={1234.5} min={0} max={2000} onValueChange={noop} />
      );
      expect(html).toContain('aria-valuetext="1.234,5"');
      root.lang = "en";
      expect(
        renderToStaticMarkup(
          <Slider aria-label="x" value={1234.5} min={0} max={2000} onValueChange={noop} />
        )
      ).toContain('aria-valuetext="1,234.5"');
    } finally {
      root.lang = before;
    }
  });

  it("hides the visible value from assistive technology (aria-valuetext says it) and formats in the platform's language by default", () => {
    const html = renderToStaticMarkup(
      <Slider aria-label="x" value={1234.5} min={0} max={2000} onValueChange={noop} />
    );
    const shown = new Intl.NumberFormat().format(1234.5);
    expect(html).toMatch(/<output[^>]*aria-hidden="true"/u);
    expect(html).toContain(`aria-valuetext="${shown}"`);
    expect(html).toContain(`>${shown}</output>`);
  });
});
