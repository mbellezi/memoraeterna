import { describe, expect, it } from "vitest";

import { contactSheetHtml, paginate, sheetRows, type SheetEntry } from "./contact-sheet";
import { buildSidecar, type CaptureLine, type CheckedResult } from "./verify";

const entry = (
  patch: {
    theme?: "dark" | "light";
    width?: number;
    variant?: string;
    vision?: "greyscale" | null;
    state?: string | null;
  } = {}
): SheetEntry => {
  const theme = patch.theme ?? "dark";
  const width = patch.width ?? 1440;
  const variant = patch.variant ?? "neighbours-11";
  const result = {
    surface: "dial",
    mode: "success",
    theme,
    width,
    locale: "pt-BR",
    frame: "own",
    state: "success",
    signature: "",
    ok: true,
    reasons: [],
    fits: [],
    missing: [],
    pageErrors: [],
    rendered: {
      htmlLang: "pt-BR",
      themeClass: theme,
      innerWidth: width,
      innerHeight: 900,
      devicePixelRatio: 1,
      reducedMotion: false,
      expectsBlank: false,
      scrollbarGutterPx: 0,
      clock: {
        startedAt: "2026-11-23T15:00:00.002Z",
        zone: "America/Sao_Paulo",
        localPinned: "2026-11-23 12:00",
        locale: "pt-BR"
      }
    },
    variant: { requested: variant, consumed: variant },
    timing: { frameMs: 5, layoutMs: 12, paintMs: 50, source: "frame" },
    driftPx: null
  } as CheckedResult;
  const file = `dial/success-${theme}-${width}.pt-BR.${variant}${patch.state ? `.${patch.state}` : ""}${patch.vision ? `.${patch.vision}` : ""}.png`;
  const capture: CaptureLine = {
    index: 0,
    kind: patch.vision ? "vision" : "base",
    file,
    sidecar: file.replace(".png", ".json"),
    state: patch.state ?? null,
    vision: patch.vision ?? null,
    size: { width, height: 900 }
  };
  return {
    file,
    sidecar: buildSidecar(capture, result, {
      run: "r",
      commit: null,
      dirty: null,
      locale: "pt-BR",
      reducedMotion: false,
      focus: null
    })
  };
};

const found = (file: string) => `../../../../docs/design/f6-mockups/${file}`;

describe("the contact sheet's rows", () => {
  it("puts dark before light, the wider capture first, then states and filtered copies", () => {
    const rows = sheetRows(
      [
        entry({ theme: "light" }),
        entry({ width: 960 }),
        entry({ vision: "greyscale" }),
        entry({ state: "focus" }),
        entry()
      ],
      () => null
    );
    expect(rows.map((row) => row.heading)).toEqual([
      "neighbours-11 · dark · success · pt-BR",
      "neighbours-11 · light · success · pt-BR"
    ]);
    expect(rows[0]!.cells.map((cell) => cell.caption)).toEqual([
      "1440 · base · ready 12 ms",
      "1440 · base · greyscale · ready 12 ms",
      "1440 · focus · ready 12 ms",
      "960 · base · ready 12 ms"
    ]);
  });

  it("puts the record's frame beside the capture only for a dataset the record has, in the theme's PNG", () => {
    const at = (name: string) =>
      sheetRows([entry({ variant: name })], (file) => found(file))[0]!.record;
    expect(at("neighbours-40")).toMatchObject({
      src: found("mock-relations.dark.png"),
      top: 900,
      height: 900
    });
    expect(at("neighbours-5")).toBeNull();
    expect(
      sheetRows([entry({ variant: "topics-300", theme: "light" })], found)[0]!.record
    ).toMatchObject({ src: found("mock-shape.light.png"), top: 900 });
    expect(at("diff-6")?.note).toContain("derives them from topics-30");
    // The record's PNG is not there: no frame, no broken image.
    expect(sheetRows([entry()], () => null)[0]!.record).toBeNull();
  });

  it("marks a capture that is not verified", () => {
    const bad = entry();
    bad.sidecar.verified = false;
    expect(sheetRows([bad], () => null)[0]!.cells[0]!.caption).toContain("NOT VERIFIED");
  });
});

describe("the contact sheet page", () => {
  it("lists every capture with its caption, half size, and the record's frame right after the first", () => {
    const rows = sheetRows([entry(), entry({ width: 960 })], found);
    const html = contactSheetHtml({ surface: "dial", run: "r1", page: 1, pages: 1, rows });
    expect(html).toContain(
      '<img src="success-dark-1440.pt-BR.neighbours-11.png" width="720" height="450"'
    );
    expect(html).toContain('<img src="success-dark-1440.pt-BR.neighbours-11.png"');
    expect(html.indexOf("record: mock-relations.dark.png")).toBeGreaterThan(
      html.indexOf("success-dark-1440.pt-BR.neighbours-11.png")
    );
    expect(html.indexOf("record: mock-relations.dark.png")).toBeLessThan(
      html.indexOf("success-dark-960.pt-BR.neighbours-11.png")
    );
    expect(html).toContain(
      "background:url('../../../../docs/design/f6-mockups/mock-relations.dark.png') 0 -0px / 720px auto"
    );
    expect(html).toContain("page 1 of 1");
  });

  it("escapes what it prints and paginates long surfaces", () => {
    expect(
      contactSheetHtml({
        surface: "<b>&",
        run: "r",
        page: 1,
        pages: 1,
        rows: []
      })
    ).toContain("&lt;b&gt;&amp;");
    expect(paginate([1, 2, 3, 4, 5, 6, 7], 3)).toEqual([[1, 2, 3], [4, 5, 6], [7]]);
  });
});
