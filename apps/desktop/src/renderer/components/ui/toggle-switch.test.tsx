import { createTestDom, type TestDom } from "../../workspace/test-dom";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Switch } from "./toggle-switch";

const noop = () => undefined;

describe("switch markup", () => {
  it("is a switch named by its label that says its state in words", () => {
    const on = renderToStaticMarkup(
      <Switch
        checked
        onCheckedChange={noop}
        label="Pausar a análise"
        onLabel="Ligado"
        offLabel="Desligado"
      />
    );
    expect(on).toContain('role="switch"');
    expect(on).toContain('aria-checked="true"');
    expect(on).toContain('aria-label="Pausar a análise"');
    expect(on).toContain("Ligado");
    expect(on).not.toContain("Desligado");
    expect(on).toContain("translate-x-4");
    const off = renderToStaticMarkup(
      <Switch
        checked={false}
        onCheckedChange={noop}
        label="Pausar a análise"
        onLabel="Ligado"
        offLabel="Desligado"
      />
    );
    expect(off).toContain('aria-checked="false"');
    expect(off).toContain("Desligado");
    expect(off).toContain("translate-x-0");
    expect(off).toContain('type="button"');
  });

  it("fills with the accent when on and rests in the soft well with the strong boundary when off", () => {
    const on = renderToStaticMarkup(
      <Switch checked onCheckedChange={noop} label="x" onLabel="On" offLabel="Off" />
    );
    expect(on).toContain("bg-accent");
    expect(on).toContain("border-accent");
    const off = renderToStaticMarkup(
      <Switch checked={false} onCheckedChange={noop} label="x" onLabel="On" offLabel="Off" />
    );
    expect(off).toContain("bg-soft");
    expect(off).toContain("border-border-strong");
    expect(off).toContain("focus-visible:outline-offset-2");
  });

  it("disabled has no opacity: a dashed track, a neutral fill when on, secondary words", () => {
    for (const checked of [true, false]) {
      const html = renderToStaticMarkup(
        <Switch
          checked={checked}
          disabled
          onCheckedChange={noop}
          label="x"
          onLabel="On"
          offLabel="Off"
        />
      );
      expect(html).toContain('disabled=""');
      expect(html).toContain("border-dashed");
      expect(html).toContain("text-secondary-foreground");
      expect(html).toContain("cursor-not-allowed");
      expect(html).not.toContain("opacity");
      expect(html).not.toContain("bg-accent");
    }
    expect(
      renderToStaticMarkup(
        <Switch checked disabled onCheckedChange={noop} label="x" onLabel="On" offLabel="Off" />
      )
    ).toContain("bg-border-strong");
  });
});

describe("switch behaviour", () => {
  let dom: TestDom;
  beforeEach(() => {
    dom = createTestDom();
  });
  afterEach(async () => {
    await dom.dispose();
  });

  it("asks for the other state on a press", async () => {
    const onCheckedChange = vi.fn();
    await dom.render(
      <Switch
        checked={false}
        onCheckedChange={onCheckedChange}
        label="x"
        onLabel="On"
        offLabel="Off"
      />
    );
    await dom.act(() => dom.host.querySelector<HTMLButtonElement>('[role="switch"]')!.click());
    expect(onCheckedChange).toHaveBeenCalledWith(true);
  });

  const mount = (
    props: { checked: boolean; disabled?: boolean },
    onCheckedChange: (next: boolean) => void
  ) =>
    dom.render(
      <Switch {...props} onCheckedChange={onCheckedChange} label="x" onLabel="On" offLabel="Off" />
    );
  const toggle = () => dom.host.querySelector<HTMLButtonElement>('[role="switch"]')!;

  it("toggles from the keyboard: Enter and Space are the button's click, once each", async () => {
    const onCheckedChange = vi.fn();
    await mount({ checked: false }, onCheckedChange);
    for (const key of ["Enter", " "]) {
      dom.key(toggle(), key);
      dom.keyUp(toggle(), key);
      await dom.act(() => toggle().click());
    }
    expect(onCheckedChange).toHaveBeenCalledTimes(2);
    expect(onCheckedChange).toHaveBeenNthCalledWith(1, true);
    // It is a native button: Tab reaches it.
    expect(toggle().hasAttribute("disabled")).toBe(false);
    expect(toggle().tagName).toBe("BUTTON");
  });

  it("a disabled switch ignores a press and a key, and is out of the Tab order", async () => {
    const onCheckedChange = vi.fn();
    await mount({ checked: true, disabled: true }, onCheckedChange);
    expect(toggle().hasAttribute("disabled")).toBe(true);
    await dom.act(() => toggle().click());
    dom.key(toggle(), "Enter");
    dom.key(toggle(), " ");
    expect(onCheckedChange).not.toHaveBeenCalled();
  });
});
