import { createTestDom, type TestDom } from "../../workspace/test-dom";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  tableHeadClass,
  tableRowClass
} from "./table";

const sample = (
  extra: { selected?: boolean; onActivate?: () => void; sort?: "ascending" } = {}
) => (
  <Table caption="Registros">
    <TableHeader>
      <tr>
        <TableHead {...(extra.sort ? { sort: extra.sort } : {})} onSort={() => undefined}>
          Nome
        </TableHead>
        <TableHead numeric>Notas</TableHead>
      </tr>
    </TableHeader>
    <TableBody>
      <TableRow
        {...(extra.selected === undefined ? {} : { selected: extra.selected })}
        {...(extra.onActivate ? { onActivate: extra.onActivate } : {})}
      >
        <TableCell>Fermentação</TableCell>
        <TableCell numeric>12</TableCell>
      </TableRow>
    </TableBody>
  </Table>
);

describe("table markup", () => {
  it("is a table named by its caption, with column headers", () => {
    const html = renderToStaticMarkup(sample());
    expect(html).toMatch(/<caption class="sr-only">Registros<\/caption>/u);
    expect(html).toContain('<th scope="col"');
    expect(html).toContain("<thead>");
    expect(html).toContain("<tbody>");
  });

  it("shows the caption when asked", () => {
    const html = renderToStaticMarkup(
      <Table caption="Registros" captionVisible>
        <TableBody />
      </Table>
    );
    expect(html).not.toContain("sr-only");
    expect(html).toContain("Registros");
  });

  it("a header that sorts and one that does not share one baseline", () => {
    const html = renderToStaticMarkup(sample());
    expect(html).toContain("align-middle");
    expect(html).not.toContain("align-bottom");
    // The plain header's text has the padding the sort button has, so both lines are as tall.
    expect(html).toMatch(/<span class="inline-flex items-center gap-1 py-0\.5">Notas/u);
    expect(html).toMatch(/<button[^>]*py-0\.5/u);
  });

  it("a numeric or nowrap header and cell never wrap; free text may", () => {
    const html = renderToStaticMarkup(
      <Table caption="x">
        <TableHeader>
          <tr>
            <TableHead>Nome</TableHead>
            <TableHead nowrap>Atualizado</TableHead>
            <TableHead numeric>Notas</TableHead>
          </tr>
        </TableHeader>
        <TableBody>
          <TableRow>
            <TableCell>Fermentação lática</TableCell>
            <TableCell nowrap>há 14 dias</TableCell>
            <TableCell numeric>12</TableCell>
          </TableRow>
        </TableBody>
      </Table>
    );
    const classOf = (text: string) =>
      new RegExp(`<(?:th|td)[^>]*class="([^"]*)"[^>]*>(?:<span[^>]*>)?${text}`, "u").exec(
        html
      )?.[1] ?? "";
    expect(classOf("Nome")).not.toContain("whitespace-nowrap");
    expect(classOf("Fermentação lática")).not.toContain("whitespace-nowrap");
    for (const text of ["Atualizado", "há 14 dias", "Notas", "12"])
      expect(classOf(text), text).toContain("whitespace-nowrap");
  });

  it("a sorted column says so by aria-sort and an arrow; an unsorted sortable one says none", () => {
    const sorted = renderToStaticMarkup(sample({ sort: "ascending" }));
    expect(sorted).toContain('aria-sort="ascending"');
    expect(sorted).toContain("<svg");
    const unsorted = renderToStaticMarkup(sample());
    expect(unsorted).toContain('aria-sort="none"');
    expect(unsorted).toContain("<button");
  });

  it("a selected row is aria-selected on the selected surface with the accent bar on its first cell", () => {
    const html = renderToStaticMarkup(sample({ selected: true }));
    expect(html).toContain('aria-selected="true"');
    expect(tableRowClass).toContain("aria-selected:bg-accent-soft");
    expect(tableRowClass).toContain("inset_3px_0_0_var(--accent)");
  });

  it("an actionable row has a tab stop and the inset focus outline; a plain row has neither", () => {
    const active = renderToStaticMarkup(sample({ onActivate: () => undefined }));
    expect(active).toContain('tabindex="0"');
    expect(active).toContain("focus-visible:-outline-offset-2");
    const plain = renderToStaticMarkup(sample());
    expect(plain).not.toContain("tabindex");
    expect(plain).not.toContain("focus-visible:-outline-offset-2");
  });

  it("numbers sit at the right edge in tabular figures, and the header rule is the strong boundary", () => {
    const html = renderToStaticMarkup(sample());
    expect(html).toContain("text-right tabular-nums");
    expect(tableHeadClass).toContain("border-border-strong");
    expect(tableRowClass).toContain("hover:bg-surface-hover");
    expect(html).not.toMatch(/opacity|#[0-9a-f]{3,6}\b/u);
  });
});

describe("table behaviour", () => {
  let dom: TestDom;
  beforeEach(() => {
    dom = createTestDom();
  });
  afterEach(async () => {
    await dom.dispose();
  });

  it("activates a row on a click, Enter and Space, and ignores keys from inside the row", async () => {
    const onActivate = vi.fn();
    await dom.render(sample({ onActivate }));
    const row = dom.host.querySelector("tbody tr")!;
    await dom.act(() => (row as HTMLElement).click());
    expect(onActivate).toHaveBeenCalledTimes(1);
    expect(dom.key(row, "Enter")).toBe(false);
    expect(dom.key(row, " ")).toBe(false);
    expect(onActivate).toHaveBeenCalledTimes(3);
    dom.key(dom.host.querySelector("tbody td")!, "Enter");
    expect(onActivate).toHaveBeenCalledTimes(3);
    dom.key(row, "a");
    expect(onActivate).toHaveBeenCalledTimes(3);
  });

  it("the sort control is a button that asks for the sort", async () => {
    const onSort = vi.fn();
    await dom.render(
      <Table caption="x">
        <TableHeader>
          <tr>
            <TableHead onSort={onSort}>Nome</TableHead>
          </tr>
        </TableHeader>
      </Table>
    );
    await dom.act(() => dom.host.querySelector<HTMLButtonElement>("th button")!.click());
    expect(onSort).toHaveBeenCalled();
  });
});
