import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { Meter, meterGeometry } from "./meter";

describe("meter geometry", () => {
  it("fills the share of the scale and has no tick without a limit", () => {
    expect(meterGeometry({ value: 25 })).toEqual({ fill: 25, over: 0, tick: null, isOver: false });
    expect(meterGeometry({ value: 3, min: 2, max: 6 })).toMatchObject({ fill: 25 });
  });

  it("puts the limit tick on the scale and keeps a value within it all accent", () => {
    expect(meterGeometry({ value: 4, max: 12, limit: 6 })).toEqual({
      fill: (4 / 12) * 100,
      over: 0,
      tick: 50,
      isOver: false
    });
    // Exactly at the limit is not over it.
    expect(meterGeometry({ value: 6, max: 12, limit: 6 }).isOver).toBe(false);
  });

  it("splits a value past the limit into the accent up to the tick and the warning beyond it", () => {
    const geometry = meterGeometry({ value: 9, max: 12, limit: 6 });
    expect(geometry.isOver).toBe(true);
    expect(geometry.fill).toBe(50);
    expect(geometry.tick).toBe(50);
    expect(geometry.over).toBe(25);
    expect(geometry.fill + geometry.over).toBe(75);
  });

  it("clamps a value outside the scale and survives a scale with no width or a bad number", () => {
    expect(meterGeometry({ value: 400 }).fill).toBe(100);
    expect(meterGeometry({ value: -3 }).fill).toBe(0);
    expect(meterGeometry({ value: 5, min: 4, max: 4 }).fill).toBe(0);
    expect(meterGeometry({ value: Number.NaN }).fill).toBe(0);
    expect(meterGeometry({ value: 3, max: 10, limit: 40 }).tick).toBe(100);
  });
});

describe("meter markup", () => {
  it("is a progressbar named by its label, with the value in text and in its value text", () => {
    const html = renderToStaticMarkup(
      <Meter label="Importando" value={42} valueText="42 %" stateWord="Em andamento" id="m" />
    );
    expect(html).toContain('role="progressbar"');
    expect(html).toContain('aria-labelledby="m-label"');
    expect(html).toMatch(/id="m-label"[^>]*>Importando</u);
    expect(html).toContain('aria-valuenow="42"');
    expect(html).toContain('aria-valuemin="0"');
    expect(html).toContain('aria-valuemax="100"');
    expect(html).toContain('aria-valuetext="42 %, Em andamento"');
    // The value and the state word are text on the page, not only attributes.
    expect(html).toContain("42 %");
    expect(html).toContain("Em andamento");
    expect(html).not.toContain('data-part="limit"');
  });

  it("is a meter with a limit: the tick, the value text with the limit, the over part solid warning", () => {
    const html = renderToStaticMarkup(
      <Meter
        label="Tópicos diretos"
        id="m"
        value={7}
        max={12}
        limit={6}
        valueText="7 · limite 6"
        stateWord="Acima do limite"
      />
    );
    expect(html).toContain('role="meter"');
    expect(html).toContain('aria-valuenow="7"');
    expect(html).toContain('aria-valuemax="12"');
    expect(html).toContain('aria-valuetext="7 · limite 6, Acima do limite"');
    expect(html).toContain('data-over="true"');
    expect(html).toContain('data-part="limit"');
    expect(html).toMatch(/data-part="over" class="[^"]*\bbg-warning\b/u);
    expect(html).toMatch(/data-part="fill" class="[^"]*\bbg-accent\b/u);
    expect(html).toMatch(/data-part="limit" class="[^"]*\bbg-foreground\b/u);
    // A shape and a word as well as the hue: the warning triangle sits beside the state word.
    expect(html).toContain("text-warning");
    expect(html).toContain("Acima do limite");
  });

  it("a value within its limit has no warning part and no triangle", () => {
    const html = renderToStaticMarkup(
      <Meter label="Gasto" value={3} max={12} limit={6} valueText="3 · limite 6" />
    );
    expect(html).toContain('role="meter"');
    expect(html).not.toContain('data-part="over"');
    expect(html).not.toContain("text-warning");
    expect(html).not.toContain("data-over");
  });

  it("lets kind override the role and clamps aria-valuenow to the scale while the words keep the truth", () => {
    const html = renderToStaticMarkup(
      <Meter label="Notas" kind="measure" value={20} max={10} valueText="20 de ~10" />
    );
    expect(html).toContain('role="meter"');
    expect(html).toContain('aria-valuenow="10"');
    expect(html).toContain("20 de ~10");
  });

  it("says done with the check and its word, and an unknown share with the ring and no value", () => {
    const done = renderToStaticMarkup(
      <Meter label="Importando" value={100} valueText="100 %" stateWord="Concluído" done />
    );
    expect(done).toContain("text-success");
    expect(done).toContain("Concluído");
    const counting = renderToStaticMarkup(
      <Meter label="Importando" value={0} valueText="Contando…" indeterminate />
    );
    expect(counting).toContain('role="progressbar"');
    expect(counting).not.toContain("aria-valuenow");
    expect(counting).toContain("motion-safe:animate-spin");
    expect(counting).toContain("Contando…");
  });

  it("can keep the label for assistive technology only, and links a description", () => {
    const html = renderToStaticMarkup(
      <Meter
        label="Orçamento"
        hideLabel
        value={1}
        valueText="1 de 4"
        aria-describedby="why"
        id="m"
      />
    );
    expect(html).toMatch(/id="m-label" class="sr-only"/u);
    expect(html).toContain('aria-describedby="why"');
  });

  it("centres the label and the value (with its glyph) on one line", () => {
    const html = renderToStaticMarkup(
      <Meter label="x" value={7} max={12} limit={6} valueText="7 · limite 6" stateWord="Acima" />
    );
    expect(html).toMatch(/<div class="flex min-w-0 items-center justify-between gap-3"><span id/u);
    expect(html).not.toContain("items-baseline");
  });

  it("an indeterminate meter is always a progressbar with no aria-valuenow, whatever limit or kind say", () => {
    for (const extra of [
      { limit: 6 },
      { kind: "measure" as const },
      { limit: 6, kind: "measure" as const }
    ]) {
      const html = renderToStaticMarkup(
        <Meter label="x" value={3} max={12} valueText="Contando…" indeterminate {...extra} />
      );
      expect(html).toContain('role="progressbar"');
      expect(html).not.toContain('role="meter"');
      expect(html).not.toContain("aria-valuenow");
    }
  });

  it("a value that is not a number, or a scale with no width, omits aria-valuenow and draws an empty track", () => {
    for (const props of [
      { value: Number.NaN },
      { value: Number.POSITIVE_INFINITY },
      { value: 5, min: 4, max: 4 },
      { value: 5, min: 9, max: 4 }
    ]) {
      const html = renderToStaticMarkup(<Meter label="x" valueText="?" {...props} />);
      expect(html).not.toContain("aria-valuenow");
      expect(html).toMatch(/data-part="fill"[^>]*style="width:0%"/u);
    }
    expect(() =>
      renderToStaticMarkup(<Meter label="x" valueText="?" value={1} max={Number.NaN} limit={2} />)
    ).not.toThrow();
  });

  it("draws with tokens only: a 6 px soft track, no opacity", () => {
    const html = renderToStaticMarkup(
      <Meter label="x" value={5} max={10} limit={8} valueText="5" />
    );
    expect(html).toContain("h-1.5");
    expect(html).toContain("bg-soft");
    expect(html).not.toMatch(/opacity|rgba|#[0-9a-f]{3,6}\b/u);
  });
});
