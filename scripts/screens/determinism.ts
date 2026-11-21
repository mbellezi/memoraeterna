/**
 * The determinism check's page side (F6 T201, A7): "two renders of one fixture are byte-identical".
 * The harness mounts a surface twice from scratch and compares what the page holds, element by
 * element, then compares the two screenshots pixel by pixel (`pixels.cjs`). This file serializes a
 * DOM subtree to one line per element or text run, and finds the first line that differs and where
 * in the tree it is, so a failure names a place, not only a verdict ("render 2 differs at
 * `main > svg > g:nth-child(3) > text`, line 412, column 18: expected `x="12.5"`, got `x="12.6"`").
 *
 * It reads a DOM through a few standard members only (`tagName`, `attributes`, `childNodes`), so the
 * tests run it over `linkedom` and the page runs it over the browser's.
 */

export interface DomSnapshot {
  /** One line per element (its tag and attributes, in document order) and per text run. */
  lines: string[];
  /** For each line, where it is in the tree: `tag#id.class:nth-child(n)` joined by ` > `. */
  paths: string[];
}

interface NodeLike {
  nodeType: number;
  nodeValue?: string | null;
  tagName?: string;
  attributes?: ArrayLike<{ name: string; value: string }>;
  childNodes?: ArrayLike<NodeLike>;
}

const ELEMENT = 1;

/**
 * React's `useId` counts up across mounts in a page (`_r_1_`, then `_r_9_` for the same element in
 * the next mount), so the number inside an id is not a difference between two renders but the
 * structure it makes is: which element an `aria-labelledby`, `htmlFor` or `aria-controls` points at.
 * Each snapshot therefore renumbers these tokens in order of first appearance (`⟨id1⟩`, `⟨id2⟩`…):
 * the same structure gets the same numbers in both renders, and ids swapped between two targets
 * do not.
 *
 * Two kinds of token. React's own forms (`_r_1_`, `:r1:`, `«r1»`) are recognised in any attribute.
 * The form a component builds by stripping the punctuation from a `useId` (`inbox-r0-option-0`,
 * `inbox-r1g-option-0`: `r` and one or two base-32 characters, or three starting with a digit, between
 * dashes) is recognised only in the attributes that hold ids or point at them (`id`, `for`, `form`,
 * `list`, `headers`, `href`, `aria-controls`, `aria-labelledby`, `aria-describedby`,
 * `aria-activedescendant`, `aria-owns`, `aria-flowto`, `aria-details`, `aria-errormessage`), never in
 * `class` or a style: `bg-red-500` and `bg-rose-500` stay different. An id that happens to look like
 * the stripped form (`-red-`) is renumbered too; a stripped id with three letters is not recognised.
 */
const reactIdToken = /_r_[0-9a-v]+_|:r[0-9a-v]+:|«r[0-9a-v]+»/gu;
const strippedIdToken = /(?<=-)r(?:[0-9a-v]{1,2}|[0-9][0-9a-v]{2})(?=-)/gu;
const idAttributes = new Set([
  "id",
  "for",
  "form",
  "list",
  "headers",
  "href",
  "aria-controls",
  "aria-labelledby",
  "aria-describedby",
  "aria-activedescendant",
  "aria-owns",
  "aria-flowto",
  "aria-details",
  "aria-errormessage"
]);

/** A mapper that numbers id tokens by first appearance, one per snapshot. */
function idRenumberer(): (attribute: string, value: string) => string {
  const seen = new Map<string, number>();
  const number = (token: string): string => {
    let n = seen.get(token);
    if (n === undefined) {
      n = seen.size + 1;
      seen.set(token, n);
    }
    return `⟨id${n}⟩`;
  };
  return (attribute, value) => {
    const replaced = value.replace(reactIdToken, number);
    return idAttributes.has(attribute) ? replaced.replace(strippedIdToken, number) : replaced;
  };
}
const TEXT = 3;

function label(element: NodeLike, index: number): string {
  const tag = (element.tagName ?? "").toLowerCase();
  const attributes = Array.from(element.attributes ?? []);
  const id = attributes.find((attribute) => attribute.name === "id")?.value;
  const surface = attributes.find((attribute) => attribute.name === "data-testid")?.value;
  return `${tag}${id ? `#${id}` : ""}${surface ? `[${surface}]` : ""}:nth-child(${index + 1})`;
}

export function serializeDom(root: NodeLike): DomSnapshot {
  const renumber = idRenumberer();
  const lines: string[] = [];
  const paths: string[] = [];
  const visit = (node: NodeLike, trail: string[], depth: number): void => {
    if (node.nodeType === TEXT) {
      const value = (node.nodeValue ?? "").replace(/\s+/gu, " ");
      if (value.trim() === "") return;
      lines.push(`${" ".repeat(depth)}"${value}"`);
      paths.push(trail.join(" > "));
      return;
    }
    if (node.nodeType !== ELEMENT) return;
    const attributes = Array.from(node.attributes ?? [])
      .map((attribute) => `${attribute.name}="${renumber(attribute.name, attribute.value)}"`)
      .join(" ");
    lines.push(
      `${" ".repeat(depth)}<${(node.tagName ?? "").toLowerCase()}${attributes ? ` ${attributes}` : ""}>`
    );
    paths.push(trail.join(" > "));
    Array.from(node.childNodes ?? []).forEach((child, index) =>
      visit(child, child.nodeType === ELEMENT ? [...trail, label(child, index)] : trail, depth + 1)
    );
  };
  visit(root, [label(root, 0)], 0);
  return { lines, paths };
}

export interface LineDifference {
  /** The 0-based line of the first difference. */
  line: number;
  /** The first differing character in that line (0-based). */
  column: number;
  path: string;
  expected: string | null;
  actual: string | null;
  /** How many lines each snapshot has. */
  lineCounts: [number, number];
}

/** A window of `line` around `column`, so a long path attribute shows the place and not a page of numbers. */
function around(line: string | undefined, column: number): string | null {
  if (line === undefined) return null;
  const start = Math.max(0, column - 40);
  const end = Math.min(line.length, column + 60);
  return `${start > 0 ? "…" : ""}${line.slice(start, end).trim()}${end < line.length ? "…" : ""}`;
}

export function firstLineDifference(a: DomSnapshot, b: DomSnapshot): LineDifference | null {
  const count = Math.max(a.lines.length, b.lines.length);
  for (let index = 0; index < count; index += 1) {
    const expected = a.lines[index];
    const actual = b.lines[index];
    if (expected === actual) continue;
    let column = 0;
    while (
      expected !== undefined &&
      actual !== undefined &&
      column < expected.length &&
      expected[column] === actual[column]
    )
      column += 1;
    return {
      line: index,
      column,
      path: a.paths[index] ?? b.paths[index] ?? "",
      expected: around(expected, column),
      actual: around(actual, column),
      lineCounts: [a.lines.length, b.lines.length]
    };
  }
  return null;
}

/** The sentence a failure prints: the first place the two renders differ. */
export function describeLineDifference(difference: LineDifference): string {
  const [first, second] = difference.lineCounts;
  const size = first === second ? "" : ` (${first} lines against ${second})`;
  return (
    `DOM differs at line ${difference.line + 1}, column ${difference.column + 1}${size}, ` +
    `${difference.path || "the root"}: first render ${difference.expected ?? "has no such line"}, ` +
    `second render ${difference.actual ?? "has no such line"}`
  );
}

/** The sentence for a pixel difference, from `pixels.cjs`'s `firstPixelDifference`. */
export function describePixelDifference(difference: {
  reason: string;
  x: number;
  y: number;
  expected: number[] | null;
  actual: number[] | null;
  count?: number;
}): string {
  if (difference.reason === "size") return "the two screenshots have different sizes";
  const colour = (value: number[] | null) => (value ? `rgba(${value.join(",")})` : "none");
  const total = difference.count === undefined ? "" : `; ${difference.count} pixels differ in all`;
  return `pixels differ first at x ${difference.x}, y ${difference.y}: first render ${colour(difference.expected)}, second render ${colour(difference.actual)}${total}`;
}
