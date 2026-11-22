// The DOM globals must exist before Radix loads: keep this import first.
import { createTestDom, type TestDom } from "../workspace/test-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTranslator } from "@app/i18n";

import { NumberField as CapField } from "./SettingControls";
import { SettingsContext, type SettingsContextValue } from "./settings-context";
import { NumberField as AdvancedField, SettingRange } from "./sections/advanced/advanced-controls";
import { formatAmount, monthlyCapMaxUsd, parseCap } from "./sections/knowledge/knowledge-model";

/**
 * In Settings a number is written only on Enter or on leaving the field (T219 round 2, V1 and V5): the
 * step keys move the number in the box, Home and End move the caret, and an emptied or unreadable text
 * keeps the focus where it was (no remount) and behaves as it did before the shared field.
 */
const en = createTranslator("en");
let dom: TestDom;

beforeEach(() => {
  dom = createTestDom();
  Object.defineProperty(dom.window.HTMLElement.prototype, "focus", {
    value(this: HTMLElement) {
      dom.focus(this);
    },
    configurable: true,
    writable: true
  });
});
afterEach(async () => {
  await dom.dispose();
});

const context = { t: en } as unknown as SettingsContextValue;
const input = () => dom.host.querySelector("input") as HTMLInputElement;

/** Calls the handler React holds for a prop, as React would (these tests' DOM has no `oninput`). */
const call = (name: string, event: Record<string, unknown> = {}) =>
  dom.act(() => {
    const el = input();
    const key = Object.keys(el).find((candidate) => candidate.startsWith("__reactProps$"));
    (el as unknown as Record<string, Record<string, (event: object) => void>>)[key ?? ""]?.[name]?.(
      { preventDefault: () => undefined, currentTarget: el, ...event }
    );
  });
const type = (text: string) =>
  call("onChange", { target: { value: text }, currentTarget: { value: text } });
const key = (name: string, init: Record<string, unknown> = {}) =>
  call("onKeyDown", { key: name, ...init });

const cap = (value: number, onCommit: (next: number) => void) => (
  <CapField
    label="Cap"
    value={value}
    format={(next) => formatAmount("en", next)}
    parse={parseCap}
    onCommit={onCommit}
    invalidMessage="Not a number"
    min={0}
    max={monthlyCapMaxUsd}
    step={1}
  />
);

describe("the spending cap field", () => {
  it("steps the number in the box with the arrows, in the field's decimals, and never writes", async () => {
    const commit = vi.fn();
    await dom.render(cap(12, commit));
    await key("ArrowUp");
    expect(input().getAttribute("value")).toBe("13.00");
    await key("ArrowDown");
    await key("ArrowDown");
    expect(input().getAttribute("value")).toBe("11.00");
    expect(commit).not.toHaveBeenCalled();
  });

  it("steps from a cap with cents by whole units and keeps them: 7.50 goes to 8.50, never to 9", async () => {
    const commit = vi.fn();
    await dom.render(cap(7.5, commit));
    expect(input().getAttribute("value")).toBe("7.50");
    await key("ArrowUp");
    expect(input().getAttribute("value")).toBe("8.50");
    await key("ArrowDown");
    await key("ArrowDown");
    expect(input().getAttribute("value")).toBe("6.50");
    expect(commit).not.toHaveBeenCalled();
  });

  it("stops at zero: it never shows a negative cap", async () => {
    const commit = vi.fn();
    await dom.render(cap(0, commit));
    await key("ArrowDown");
    expect(input().getAttribute("value")).toBe("0.00");
    await key("PageDown");
    expect(input().getAttribute("value")).toBe("0.00");
    expect(commit).not.toHaveBeenCalled();
  });

  it("leaves Home and End to the caret: they write nothing and change nothing", async () => {
    const commit = vi.fn();
    await dom.render(cap(12, commit));
    const prevented = vi.fn();
    await key("Home", { preventDefault: prevented });
    await key("End", { preventDefault: prevented });
    expect(prevented).not.toHaveBeenCalled();
    expect(input().getAttribute("value")).toBe("12.00");
    expect(commit).not.toHaveBeenCalled();
  });

  it("writes a stepped number only on Enter or on leaving the field", async () => {
    const commit = vi.fn();
    await dom.render(cap(12, commit));
    await key("ArrowUp");
    await key("Enter");
    expect(commit).toHaveBeenCalledExactlyOnceWith(13);
    await key("ArrowUp");
    await call("onBlur");
    expect(commit).toHaveBeenCalledTimes(2);
  });

  it("says in place that an emptied or unreadable box is not a number, writes nothing and keeps the same field (so its focus)", async () => {
    const commit = vi.fn();
    await dom.render(cap(12, commit));
    const field = input();
    await type("");
    await key("Enter");
    expect(dom.host.textContent).toContain("Not a number");
    expect(input()).toBe(field);
    await type("lots");
    await key("Enter");
    expect(dom.host.textContent).toContain("Not a number");
    expect(commit).not.toHaveBeenCalled();
  });
});

const spec = { kind: "decimal", min: 0, max: 1, step: 0.01 } as const;
const advanced = (value: number, onCommit: (next: number) => void) => (
  <SettingsContext.Provider value={context}>
    <AdvancedField
      id="matching-x"
      label="Similarity"
      value={value}
      control={spec}
      locale="en"
      onCommit={onCommit}
    />
  </SettingsContext.Provider>
);

describe("a matching value's number field", () => {
  it("does not write on Home, End or the arrows, only on Enter or on leaving", async () => {
    const commit = vi.fn();
    await dom.render(advanced(0.92, commit));
    await key("Home");
    await key("End");
    expect(input().getAttribute("value")).toBe("0.92");
    expect(commit).not.toHaveBeenCalled();
    await key("ArrowDown");
    expect(input().getAttribute("value")).toBe("0.91");
    expect(commit).not.toHaveBeenCalled();
    await key("Enter");
    expect(commit).toHaveBeenCalledExactlyOnceWith(0.91);
  });

  it("puts the saved value back for an unreadable or an emptied text, in the same field (so its focus), with no message", async () => {
    const commit = vi.fn();
    await dom.render(advanced(0.92, commit));
    const field = input();
    await type("abc");
    await key("Enter");
    expect(input().getAttribute("value")).toBe("0.92");
    await type("");
    await key("Enter");
    expect(input().getAttribute("value")).toBe("0.92");
    expect(input()).toBe(field);
    expect(dom.host.textContent).not.toContain("Type a number");
    expect(commit).not.toHaveBeenCalled();
  });

  it("brings a number outside the limits in before it writes it", async () => {
    const commit = vi.fn();
    await dom.render(advanced(0.92, commit));
    await type("5");
    await key("Enter");
    expect(commit).toHaveBeenCalledExactlyOnceWith(1);
  });
});

describe("the graph zoom slider", () => {
  const slider = (onCommit: (next: number) => void) => (
    <SettingRange
      label="Zoom"
      value={1}
      min={0.5}
      max={1.5}
      step={0.1}
      format={(next) => `${next}×`}
      onCommit={onCommit}
    />
  );
  const range = () => dom.host.querySelector("input") as HTMLInputElement;
  const fire = (name: string, event: Record<string, unknown>) =>
    dom.act(() => {
      const el = range();
      const key = Object.keys(el).find((candidate) => candidate.startsWith("__reactProps$"));
      (el as unknown as Record<string, Record<string, (event: object) => void>>)[key ?? ""]?.[
        name
      ]?.({ currentTarget: el, ...event });
    });

  it("saves when let go or left, never at a tick, and again on leaving while a failed save left it unsaved", async () => {
    const commit = vi.fn();
    await dom.render(slider(commit));
    await fire("onChange", { target: { value: "1.2" }, currentTarget: { value: "1.2" } });
    expect(commit).not.toHaveBeenCalled();
    await fire("onPointerUp", { currentTarget: { value: "1.2" } });
    expect(commit).toHaveBeenLastCalledWith(1.2);
    // The save failed, so the saved value is still 1: leaving the control saves it again, as before.
    await fire("onBlur", { currentTarget: { value: "1.2" } });
    expect(commit).toHaveBeenCalledTimes(2);
    // At the saved value nothing is written.
    await fire("onBlur", { currentTarget: { value: "1" } });
    expect(commit).toHaveBeenCalledTimes(2);
  });
});
