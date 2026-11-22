import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { createTranslator } from "@app/i18n";

import { ChoiceCards, SelectControl, SwitchControl } from "./SettingControls";

const t = createTranslator("pt-BR");
const noop = () => undefined;
const option = (value: string, tag?: string) => ({
  value,
  label: value,
  description: `${value} description`,
  ...(tag ? { tag } : {})
});

describe("the Settings control kit on the shared primitives", () => {
  it("lays four cards out 2 x 2 until the column holds four across, and three in one row", () => {
    const four = renderToString(
      <ChoiceCards
        label="Onde"
        value="a"
        onChange={noop}
        options={["a", "b", "c", "d"].map((value) => option(value))}
      />
    );
    // A container query on the column's own width, never `auto-fit`, which left one card alone.
    expect(four).toContain("grid-cols-2");
    expect(four).toContain("@[40rem]:grid-cols-4");
    expect(four).not.toContain("auto-fit");
    const three = renderToString(
      <ChoiceCards
        label="Quanto"
        value="a"
        onChange={noop}
        options={["a", "b", "c"].map((value) => option(value))}
      />
    );
    expect(three).toContain("grid-cols-3");
    expect(three).not.toContain("@[40rem]:grid-cols-4");
  });

  it("marks the chosen card one way, with the tag as a word at its foot", () => {
    const html = renderToString(
      <ChoiceCards
        label="Onde"
        value="b"
        onChange={noop}
        options={[option("a"), option("b", "recomendada")]}
      />
    );
    const chosen = /<button[^>]*aria-checked="true"[^>]*>/.exec(html)?.[0] ?? "";
    expect(chosen).toContain("border-accent");
    expect(chosen).toContain("bg-surface-selected");
    expect(chosen).toContain("focus-ring");
    expect(html).toContain("recomendada");
    // A tag is one line and never clipped inside its pill, at any card width.
    const tag = /<span[^>]*h-5[^>]*>/.exec(html)?.[0] ?? "";
    expect(tag).toContain("whitespace-nowrap");
  });

  it("draws the switch and the select with the shared primitives: the word beside the switch, the lock on a disabled select", () => {
    const html = renderToString(
      <>
        <SwitchControl t={t} label="Só na tomada" checked onChange={noop} />
        <SelectControl
          label="Idioma"
          value="a"
          options={[{ value: "a", label: "A" }]}
          onChange={noop}
          disabled
        />
      </>
    );
    expect(html).toContain('role="switch"');
    expect(html).toContain("Ligado");
    expect(html).toContain("lucide-lock");
  });
});
