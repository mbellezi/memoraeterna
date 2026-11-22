/**
 * The raw-colour codemod (F6 T220, D19): rewrites raw Tailwind palette classes in renderer source to
 * the token classes of `R/tokens.css` (mapped onto the Tailwind theme by `styles.css`).
 *
 *   tsx scripts/codemods/palette-pairs.ts [--write] <file>...
 *
 * Without `--write` it only reports. For every file it prints how many classes it rewrote and every
 * raw class it could not map (an "unknown": a shade or a pair the table does not know, or a class
 * with a runtime opacity). Unknowns are left in place and handled by hand: a token has no opacity,
 * so `bg-cyan-500/20` is a design call (a soft tint, or a selected row with its accent bar), never
 * a mechanical one.
 *
 * What the table decides (`R/tokens.css`, the F5 and F6 design records):
 *   - a light class and its `dark:` twin collapse into the one token that flips by theme
 *     (`text-slate-600 dark:text-slate-300` becomes `text-secondary-foreground`); the twin must be a
 *     dark-side shade of the same colour role, else both stay and are reported;
 *   - neutrals (slate, gray, zinc, neutral, stone, white) become the surface, ink and border tokens;
 *   - cyan and teal are the accent; red and rose are danger; amber, yellow and orange are warning;
 *     emerald, green and lime are success; blue, sky and indigo are info;
 *   - violet, purple, fuchsia and pink are neutral (D19: no violet AI accent);
 *   - `text-white` is `text-accent-foreground` (the text on a solid fill).
 * Classes that are already tokens are never touched, so a second run changes nothing.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const families = [
  "red",
  "orange",
  "amber",
  "yellow",
  "lime",
  "green",
  "emerald",
  "teal",
  "cyan",
  "sky",
  "blue",
  "indigo",
  "violet",
  "purple",
  "fuchsia",
  "pink",
  "rose",
  "slate",
  "gray",
  "zinc",
  "neutral",
  "stone"
] as const;

type Family = (typeof families)[number];
type Role = "neutral" | "accent" | "info" | "success" | "warning" | "danger" | "plain";

const roleOf: Record<Family | "white" | "black", Role> = {
  slate: "neutral",
  gray: "neutral",
  zinc: "neutral",
  neutral: "neutral",
  stone: "neutral",
  white: "neutral",
  black: "neutral",
  cyan: "accent",
  teal: "accent",
  blue: "info",
  sky: "info",
  indigo: "info",
  emerald: "success",
  green: "success",
  lime: "success",
  amber: "warning",
  yellow: "warning",
  orange: "warning",
  red: "danger",
  rose: "danger",
  violet: "plain",
  purple: "plain",
  fuchsia: "plain",
  pink: "plain"
};

/** The property prefixes the ratchet counts (`rawColourClassesAll`). */
const rawClass = new RegExp(
  `^(text|bg|border(?:-[trblxyse])?|ring|ring-offset|fill|stroke|divide|outline|placeholder|from|via|to|decoration|caret|accent|shadow)-(?:(${families.join("|")})-([0-9]{2,3})|(white|black))(?:/([0-9]+|\\[[^\\]]+\\]))?$`,
  "u"
);

interface Parsed {
  /** Everything before the base class, as written (`hover:`, `dark:hover:`, `md:`). */
  variants: string[];
  /** The `!` important marker, kept in front of the base. */
  important: boolean;
  prop: string;
  family: Family | "white" | "black";
  shade: number | null;
  opacity: string | null;
}

/** Splits `variants:base` at the last top-level colon (a colon inside `[...]` belongs to the base). */
function splitVariants(token: string): { variants: string[]; base: string } {
  let depth = 0;
  let cut = -1;
  for (let index = 0; index < token.length; index += 1) {
    const char = token[index];
    if (char === "[" || char === "(") depth += 1;
    else if (char === "]" || char === ")") depth -= 1;
    else if (char === ":" && depth === 0) cut = index;
  }
  return cut === -1
    ? { variants: [], base: token }
    : { variants: token.slice(0, cut).split(":"), base: token.slice(cut + 1) };
}

export function parseRawClass(token: string): Parsed | null {
  const { variants, base } = splitVariants(token);
  const important = base.startsWith("!");
  const match = rawClass.exec(important ? base.slice(1) : base);
  if (!match) return null;
  const family = (match[2] ?? match[4]) as Family | "white" | "black";
  return {
    variants,
    important,
    prop: match[1]!,
    family,
    shade: match[3] === undefined ? null : Number(match[3]),
    opacity: match[5] ?? null
  };
}

/** Which property family a prefix belongs to: the token names differ per property. */
type PropKind = "text" | "bg" | "border" | "ring" | "divide" | "other";

function kindOf(prop: string): PropKind {
  if (prop === "text") return "text";
  if (prop === "bg") return "bg";
  if (prop.startsWith("border")) return "border";
  if (prop === "ring" || prop === "outline" || prop === "ring-offset") return "ring";
  if (prop === "divide") return "divide";
  if (["fill", "stroke", "decoration", "caret", "accent"].includes(prop)) return "text";
  return "other";
}

/**
 * The token a light-side (or lone) class becomes, or null when the table has no answer. `hovered`
 * is true under a `hover:` or `group-hover:` variant, where a solid accent steps to its hover shade
 * and a neutral fill to `--surface-hover`.
 */
function tokenFor(parsed: Parsed, hovered: boolean): string | null {
  if (parsed.opacity !== null) return null;
  const kind = kindOf(parsed.prop);
  if (kind === "other") return null;
  const { family, shade } = parsed;
  const role = roleOf[family];
  if (family === "black") return null;
  if (family === "white") {
    if (kind === "bg") return hovered ? "surface-hover" : "surface";
    if (kind === "text") return "accent-foreground";
    if (kind === "border") return "border";
    return null;
  }
  const s = shade ?? 500;
  const soft = s <= 200 || s >= 900;
  if (role === "neutral") {
    if (kind === "text") {
      if (s >= 700) return "foreground";
      if (s === 600) return "secondary-foreground";
      if (s >= 400) return "muted-foreground";
      return null;
    }
    if (kind === "bg") {
      if (s <= 200) return hovered ? "surface-hover" : "soft";
      if (s >= 800) return hovered ? "surface-hover" : "surface";
      return null;
    }
    if (kind === "border") return s <= 200 ? "border" : "border-strong";
    if (kind === "divide") return "border";
    return "border-strong";
  }
  const token = role === "plain" ? null : role === "accent" ? "accent" : role;
  if (kind === "text") return token ?? "secondary-foreground";
  if (kind === "bg") {
    if (role === "plain") return soft ? "soft" : null;
    if (soft) return role === "accent" ? "accent-soft" : `${role}-soft`;
    return hovered && role === "accent" ? "accent-hover" : (token as string);
  }
  if (kind === "border" || kind === "ring" || kind === "divide") {
    return token ?? "border-strong";
  }
  return null;
}

/** Whether `dark` is a plausible dark-theme twin of the light class `light` (same colour role, dark-side shade). */
function darkTwin(light: Parsed, dark: Parsed): boolean {
  if (light.opacity !== null || dark.opacity !== null) return false;
  if (light.prop !== dark.prop) return false;
  const kind = kindOf(light.prop);
  const lightRole = roleOf[light.family];
  const darkRole = roleOf[dark.family];
  if (lightRole !== darkRole) return false;
  const s = dark.shade;
  if (dark.family === "white") return kind === "text" || kind === "border";
  if (s === null) return false;
  if (kind === "text") return s <= 400;
  if (kind === "bg") return s >= 700;
  if (lightRole === "neutral") return s >= 600;
  return true;
}

export interface ClassResult {
  output: string;
  replaced: number;
  /** Raw classes the table could not map, in order, each with the reason. */
  unknown: Array<{ token: string; reason: string }>;
}

const variantsKey = (variants: string[]) =>
  variants
    .filter((variant) => variant !== "dark")
    .sort()
    .join(":");
const isHover = (variants: string[]) =>
  variants.some((variant) => variant === "hover" || variant === "group-hover");

/** Rewrites one run of whitespace-separated classes. Classes outside the table are kept as written. */
export function transformClassString(input: string): ClassResult {
  const parts = input.split(/( +)/u);
  const tokens = parts.filter((_, index) => index % 2 === 0);
  const parsed = tokens.map((token) => parseRawClass(token));
  const replacement = new Map<number, string | null>();
  const unknown: ClassResult["unknown"] = [];
  const handled = new Set<number>();
  let replaced = 0;

  const emit = (parsedToken: Parsed): string | null => {
    const name = tokenFor(parsedToken, isHover(parsedToken.variants));
    if (name === null) return null;
    const prefix = parsedToken.variants.filter((variant) => variant !== "dark").join(":");
    const important = parsedToken.important ? "!" : "";
    return `${prefix ? `${prefix}:` : ""}${important}${parsedToken.prop}-${name}`;
  };

  // Pass one: a dark class pairs with the light class that has the same property and other variants.
  for (let index = 0; index < tokens.length; index += 1) {
    const dark = parsed[index];
    if (!dark || !dark.variants.includes("dark") || handled.has(index)) continue;
    const twinIndex = parsed.findIndex(
      (candidate, other) =>
        other !== index &&
        !handled.has(other) &&
        candidate !== null &&
        !candidate.variants.includes("dark") &&
        candidate.prop === dark.prop &&
        variantsKey(candidate.variants) === variantsKey(dark.variants)
    );
    if (twinIndex === -1) continue;
    const light = parsed[twinIndex]!;
    const name = darkTwin(light, dark) ? emit(light) : null;
    if (name === null) {
      unknown.push({
        token: `${tokens[twinIndex]} ${tokens[index]}`,
        reason: "a pair the table does not know"
      });
      handled.add(index);
      handled.add(twinIndex);
      continue;
    }
    replacement.set(twinIndex, name);
    replacement.set(index, null);
    handled.add(index);
    handled.add(twinIndex);
    replaced += 2;
  }

  // Pass two: what is left. A lone light class maps by its shade; a lone dark class is never mechanical.
  for (let index = 0; index < tokens.length; index += 1) {
    const item = parsed[index];
    if (!item || handled.has(index)) continue;
    if (item.variants.includes("dark")) {
      unknown.push({ token: tokens[index]!, reason: "a dark class with no light twin" });
      continue;
    }
    if (item.opacity !== null) {
      unknown.push({
        token: tokens[index]!,
        reason: "a runtime opacity: a token has none (a design call)"
      });
      continue;
    }
    const name = emit(item);
    if (name === null) {
      unknown.push({ token: tokens[index]!, reason: "no token for this shade or property" });
      continue;
    }
    replacement.set(index, name);
    replaced += 1;
  }

  // Rebuild: dropped tokens take their following space with them; a token already written twice is kept once.
  const seen = new Set<string>();
  const out: string[] = [];
  for (let index = 0; index < tokens.length; index += 1) {
    const next = replacement.has(index) ? replacement.get(index)! : tokens[index]!;
    if (next === null || (replacement.has(index) && seen.has(next))) continue;
    seen.add(next);
    out.push(next);
  }
  // Keep the original spacing when nothing was dropped; otherwise join with single spaces.
  const dropped = tokens.length !== out.length;
  const output = dropped
    ? out.join(" ")
    : parts.map((part, index) => (index % 2 === 0 ? out[index / 2]! : part)).join("");
  return { output, replaced, unknown };
}

export interface SourceResult {
  output: string;
  replaced: number;
  unknown: Array<{ line: number; token: string; reason: string }>;
}

/** A run of class-like tokens joined by single spaces: no quotes, braces, angle brackets or `=`. */
const classRun = /[^\s"'`{}<>=;,]+(?: +[^\s"'`{}<>=;,]+)*/gu;

/** Rewrites every run of class-like tokens that holds a raw colour class, anywhere in a TS/TSX source. */
export function transformSource(source: string): SourceResult {
  const lineStarts = [0];
  for (let index = source.indexOf("\n"); index !== -1; index = source.indexOf("\n", index + 1))
    lineStarts.push(index + 1);
  const lineOf = (offset: number) => {
    let low = 0;
    let high = lineStarts.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (lineStarts[middle]! <= offset) low = middle;
      else high = middle - 1;
    }
    return low + 1;
  };
  let replaced = 0;
  const unknown: SourceResult["unknown"] = [];
  const output = source.replace(classRun, (run, offset: number) => {
    if (!run.split(" ").some((token) => parseRawClass(token) !== null)) return run;
    const result = transformClassString(run);
    replaced += result.replaced;
    for (const item of result.unknown) unknown.push({ line: lineOf(offset), ...item });
    return result.output;
  });
  return { output, replaced, unknown };
}

function main(argv: string[]) {
  const write = argv.includes("--write");
  const files = argv.filter((argument) => !argument.startsWith("--"));
  if (files.length === 0) {
    console.error("usage: tsx scripts/codemods/palette-pairs.ts [--write] <file>...");
    process.exit(2);
  }
  let total = 0;
  let unknownTotal = 0;
  for (const file of files) {
    const source = readFileSync(file, "utf8");
    const result = transformSource(source);
    total += result.replaced;
    unknownTotal += result.unknown.length;
    console.log(`${file}: ${result.replaced} classes rewritten, ${result.unknown.length} unknown`);
    for (const item of result.unknown)
      console.log(`  ${file}:${item.line}  ${item.token}  (${item.reason})`);
    if (write && result.output !== source) writeFileSync(file, result.output);
  }
  console.log(
    `${write ? "wrote" : "dry run"}: ${total} classes rewritten, ${unknownTotal} unknown`
  );
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main(process.argv.slice(2));
