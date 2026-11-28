import { stances, type Stance } from "../../lib/relation-stance";

/**
 * The colours of a graph, read from the design tokens (`tokens.css`) and never written here. A
 * graph reads the theme (design record 4.1): its canvas is the page's own ground, its labels are the
 * primary text, its lines rest in `--border-strong` and take the stance colour only on emphasis
 * (F6 D8) and, on the Map › Grafo's branch scope, a topic is a tinted hull (`--graph-topic-1..6`,
 * option B: an AREA) whose notes' dots take the topic's ink (`--graph-topic-1..6-ink`); a note
 * outside any drawn topic is the neutral `--graph-note-dot`. What recedes steps down an ink rank, never an opacity: a receding dot
 * and label take `--text-tertiary`. A canvas cannot use CSS variables, so the
 * reader resolves them through `getComputedStyle` on the graph's container and hands back
 * `#rrggbb` strings only. Anything that is not exactly `#rrggbb` is refused (Sigma's colour parsing
 * and the blends of `interaction.ts` take no other form), and a token that cannot be read falls
 * back to the light value `tokens.css` declares (a test keeps them equal), so a graph is never
 * drawn with a colour nobody chose.
 */
export const graphTokenNames = {
  canvas: "--surface-canvas",
  label: "--text-primary",
  labelMuted: "--text-secondary",
  /** Lines at rest: the boundary token, 3:1 on the canvas in both themes. */
  edge: "--border-strong",
  /** The Grafo's lines between two topics at rest: one step quieter, still 3:1 on the canvas. */
  edgeBetween: "--graph-edge-between",
  /** What recedes (a dot or a label while another mark is emphasised): the next ink rank. */
  quiet: "--text-tertiary",
  /** The mark of the chosen note: the focus ring every chart draws (design §4.3). */
  accent: "--accent",
  note: "--object-note",
  /** The dot of a note outside any drawn topic (option B): neutral, 3:1 on the grounds. */
  noteDot: "--graph-note-dot",
  /** The edge of a topic's area (its hull or disc, option B): decorative, the tint is the area. */
  areaEdge: "--border-subtle"
} as const;

/**
 * Relation kind → token (F6 D6): the hue of a relation's lines (on emphasis), its kind glyph and
 * its kind word, in every view. The topic colours (`topicColour`) are for Map › Grafo's branch
 * scope only, on its note dots and legend swatches (owner, Q4); a relation mark never takes them.
 */
export const graphStanceTokenNames: Readonly<Record<Stance, string>> = {
  supports: "--stance-supports",
  contradicts: "--stance-contradicts",
  extends: "--stance-extends",
  depends_on: "--stance-depends-on",
  example_of: "--stance-example-of",
  related: "--stance-related"
};

/** The token of a relation kind's hue (`--stance-*`), for SVG and CSS that write `var(...)`. */
export function relationKindTokenName(kind: Stance): string {
  return graphStanceTokenNames[kind];
}

/**
 * How many topic colours there are (six, D84 (1)); a topic group's `colourIndex` i is
 * `--graph-topic-<i mod 6 + 1>` (its area tint) and `--graph-topic-<i mod 6 + 1>-ink` (its dot),
 * so a seventh topic shares the first colour.
 */
export const graphTopicColourCount = 6;

const wrap = (index: number, count: number) => ((Math.trunc(index) % count) + count) % count;

/** `--graph-topic-<index + 1>`, the area tint of colour index `index` (taken modulo the count). */
export function graphTopicTokenName(index: number): string {
  return `--graph-topic-${wrap(index, graphTopicColourCount) + 1}`;
}

/** `--graph-topic-<index + 1>-ink`, the mark-strength ink of the same hue (option B, a dot only). */
export function graphTopicInkTokenName(index: number): string {
  return `${graphTopicTokenName(index)}-ink`;
}

export interface GraphPalette {
  /** The canvas, the page's own ground (`--surface-canvas`): label plates and a line's knock-out are drawn in it. */
  canvas: string;
  label: string;
  labelMuted: string;
  /** A relation's line at rest (`--border-strong`). */
  edge: string;
  /** A line between two topics at rest (`--graph-edge-between`). */
  edgeBetween: string;
  /** What recedes (`--text-tertiary`): a dot or a label that is not part of the emphasis. */
  quiet: string;
  /** The chosen note's ring (`--accent`). */
  accent: string;
  /** The colour of a note (`--object-note`) where no topic colours it. */
  note: string;
  /** The colour of each relation stance (`--stance-*`). */
  stance: Readonly<Record<Stance, string>>;
  /** `--graph-topic-1..6`, in order: each topic's area tint (its hull on the Grafo). */
  topic: readonly string[];
  /** `--graph-topic-1..6-ink`, in order: the dot of a note inside that topic's hull. */
  topicInk: readonly string[];
  /** `--graph-note-dot`: the neutral dot of a note outside any drawn topic. */
  noteDot: string;
  /** `--border-subtle`: the edge of a topic's area (hull or disc). */
  areaEdge: string;
}

/** The light values `tokens.css` declares, used only for a token the element cannot resolve. */
export const fallbackGraphPalette: GraphPalette = {
  canvas: "#f5f7f9",
  label: "#263140",
  labelMuted: "#4a5668",
  edge: "#78859a",
  edgeBetween: "#808da1",
  quiet: "#5a6577",
  accent: "#07707f",
  note: "#527017",
  stance: {
    supports: "#117950",
    contradicts: "#9a1f29",
    extends: "#2b5ac3",
    depends_on: "#945e02",
    example_of: "#6a3378",
    related: "#5a6577"
  },
  topic: ["#ffdcca", "#d9eecb", "#eddeff", "#efe7c0", "#ffd9e5", "#bff2ee"],
  topicInk: ["#652c03", "#608d39", "#9076ac", "#8e8142", "#a67284", "#488c88"],
  noteDot: "#4a5668",
  areaEdge: "#e3e8ee"
};

/** The topic's area tint of `colourIndex` in `palette` (the index is taken modulo the count). */
export function topicColour(palette: GraphPalette, colourIndex: number): string {
  if (palette.topic.length === 0) return palette.note;
  return palette.topic[wrap(colourIndex, palette.topic.length)]!;
}

/** The topic's ink of `colourIndex` (a note dot inside its hull); the neutral dot when none. */
export function topicInkColour(palette: GraphPalette, colourIndex: number): string {
  if (palette.topicInk.length === 0) return palette.noteDot;
  return palette.topicInk[wrap(colourIndex, palette.topicInk.length)]!;
}

const hexColor = /^#[0-9a-fA-F]{6}$/u;

/** The colour as lower-case `#rrggbb`, or null for any other form (short hex, rgb(), names, alpha). */
export function parseGraphColor(value: string | null | undefined): string | null {
  const trimmed = value?.trim() ?? "";
  return hexColor.test(trimmed) ? trimmed.toLowerCase() : null;
}

/** The part of a computed style the reader uses, so a test needs no DOM. */
export interface TokenStyle {
  getPropertyValue(name: string): string;
}
export type TokenStyleReader = (element: Element) => TokenStyle;

const computedStyle: TokenStyleReader = (element) => getComputedStyle(element);

/** The graph palette as `element` resolves the tokens now. */
export function readGraphPalette(
  element: Element,
  read: TokenStyleReader = computedStyle
): GraphPalette {
  const style = read(element);
  const color = (name: string, fallback: string) =>
    parseGraphColor(style.getPropertyValue(name)) ?? fallback;
  return {
    canvas: color(graphTokenNames.canvas, fallbackGraphPalette.canvas),
    label: color(graphTokenNames.label, fallbackGraphPalette.label),
    labelMuted: color(graphTokenNames.labelMuted, fallbackGraphPalette.labelMuted),
    edge: color(graphTokenNames.edge, fallbackGraphPalette.edge),
    edgeBetween: color(graphTokenNames.edgeBetween, fallbackGraphPalette.edgeBetween),
    quiet: color(graphTokenNames.quiet, fallbackGraphPalette.quiet),
    accent: color(graphTokenNames.accent, fallbackGraphPalette.accent),
    note: color(graphTokenNames.note, fallbackGraphPalette.note),
    stance: Object.fromEntries(
      stances.map((stance) => [
        stance,
        color(graphStanceTokenNames[stance], fallbackGraphPalette.stance[stance])
      ])
    ) as Record<Stance, string>,
    topic: fallbackGraphPalette.topic.map((fallback, index) =>
      color(graphTopicTokenName(index), fallback)
    ),
    topicInk: fallbackGraphPalette.topicInk.map((fallback, index) =>
      color(graphTopicInkTokenName(index), fallback)
    ),
    noteDot: color(graphTokenNames.noteDot, fallbackGraphPalette.noteDot),
    areaEdge: color(graphTokenNames.areaEdge, fallbackGraphPalette.areaEdge)
  };
}

export function samePalette(left: GraphPalette, right: GraphPalette): boolean {
  return (
    left.canvas === right.canvas &&
    left.label === right.label &&
    left.labelMuted === right.labelMuted &&
    left.edge === right.edge &&
    left.quiet === right.quiet &&
    left.accent === right.accent &&
    left.note === right.note &&
    stances.every((stance) => left.stance[stance] === right.stance[stance]) &&
    left.noteDot === right.noteDot &&
    left.areaEdge === right.areaEdge &&
    left.topic.length === right.topic.length &&
    left.topic.every((colour, index) => colour === right.topic[index]) &&
    left.topicInk.length === right.topicInk.length &&
    left.topicInk.every((colour, index) => colour === right.topicInk[index])
  );
}

/** What a theme change reaches: the root's class and style, and the OS colour scheme. */
export interface ThemeChangeSource {
  observeRoot(onChange: () => void): () => void;
  observeScheme(onChange: () => void): () => void;
}

function browserThemeSource(): ThemeChangeSource {
  return {
    observeRoot(onChange) {
      const observer = new MutationObserver(onChange);
      observer.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ["class", "style", "data-theme"]
      });
      return () => observer.disconnect();
    },
    observeScheme(onChange) {
      if (typeof window.matchMedia !== "function") return () => undefined;
      const query = window.matchMedia("(prefers-color-scheme: dark)");
      query.addEventListener("change", onChange);
      return () => query.removeEventListener("change", onChange);
    }
  };
}

/**
 * Reads the palette again whenever the theme changes and calls `onChange` with it when a colour
 * differs, so a canvas repaints with the new colours without being rebuilt. The returned function
 * stops watching and is safe to call twice.
 */
export function watchGraphPalette(
  element: Element,
  onChange: (palette: GraphPalette) => void,
  options: { source?: ThemeChangeSource; read?: TokenStyleReader } = {}
): () => void {
  const source = options.source ?? browserThemeSource();
  let current = readGraphPalette(element, options.read);
  let stopped = false;
  const reread = () => {
    if (stopped) return;
    const next = readGraphPalette(element, options.read);
    if (samePalette(current, next)) return;
    current = next;
    onChange(next);
  };
  const stops = [source.observeRoot(reread), source.observeScheme(reread)];
  return () => {
    if (stopped) return;
    stopped = true;
    for (const stop of stops) stop();
  };
}
