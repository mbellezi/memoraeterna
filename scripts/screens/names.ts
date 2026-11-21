/**
 * What a capture is called, and how a run names the dimensions it renders (F6 T201).
 *
 * Two naming schemes, never mixed in one run:
 * - the legacy one, for a run that uses none of the harness flags (`--variant`, `--vision`,
 *   `--reduced-motion`, `--interact`, `--contact-sheet`, `--determinism`, `--out`, `--timing`):
 *   `<mode>-<theme>-<width>.png` and, under `--focus`, `<mode>-<theme>-<width>-focus.png`, exactly
 *   as before, in `.cache/f5/screens/<run>/<surface>/`;
 * - the harness one: the same stem, then a dot-separated tag for every dimension that was rendered,
 *   in a fixed order: `<mode>-<theme>-<width>.<locale>[.<variant>][.<state>][.<motion>][.<vision>].png`,
 *   for example `success-dark-1440.pt-BR.neighbours-40.focus.greyscale.png`, with a `.json` sidecar of
 *   the same stem that states what the page reported it rendered. The file name never leaves out a
 *   dimension that was set, so a capture cannot be mistaken for another variant, theme, locale,
 *   language, motion setting or filter.
 */
import type { LanguageCode } from "../../packages/i18n/src/index";
import { supportedLanguageCodes } from "../../packages/i18n/src/index";
import { screenModes, type ScreenMode } from "../../apps/desktop/src/renderer/workspace/surfaces";
import { isVisionFilter, type VisionFilter } from "./filters";
import { isVariantName } from "./fixtures/variants";

export type ScreenTheme = "light" | "dark";

export interface ShotName {
  mode: ScreenMode;
  theme: ScreenTheme;
  width: number;
  locale: LanguageCode;
  variant: string | null;
  /** `focus` (the run's `--focus`) or an interaction state's name. */
  state: string | null;
  reducedMotion: boolean;
  vision: VisionFilter | null;
}

/** `<mode>-<theme>-<width>[-focus].png`: the name every run has always written. */
export function legacyShotName(
  job: { mode: ScreenMode; theme: ScreenTheme; width: number },
  focus: boolean
): string {
  return `${job.mode}-${job.theme}-${job.width}${focus ? "-focus" : ""}.png`;
}

export const reducedMotionTag = "reduced-motion";

export function harnessShotStem(shot: ShotName): string {
  return [
    `${shot.mode}-${shot.theme}-${shot.width}`,
    shot.locale,
    ...(shot.variant ? [shot.variant] : []),
    ...(shot.state ? [shot.state] : []),
    ...(shot.reducedMotion ? [reducedMotionTag] : []),
    ...(shot.vision ? [shot.vision] : [])
  ].join(".");
}

export const harnessShotName = (shot: ShotName): string => `${harnessShotStem(shot)}.png`;
export const sidecarName = (shot: ShotName): string => `${harnessShotStem(shot)}.json`;

/** The inverse of `harnessShotName`; null for a name that is not one (a legacy name, a sidecar, a sheet). */
export function parseHarnessShotName(file: string): ShotName | null {
  if (!file.endsWith(".png")) return null;
  const [stem, ...tags] = file.slice(0, -4).split(".");
  const head = /^(loading|empty|error|success)-(light|dark)-(\d+)$/u.exec(stem ?? "");
  if (!head) return null;
  const mode = head[1] as ScreenMode;
  if (!screenModes.includes(mode)) return null;
  const locale = tags.shift();
  if (!locale || !(supportedLanguageCodes as readonly string[]).includes(locale)) return null;
  const shot: ShotName = {
    mode,
    theme: head[2] as ScreenTheme,
    width: Number(head[3]),
    locale: locale as LanguageCode,
    variant: null,
    state: null,
    reducedMotion: false,
    vision: null
  };
  for (const tag of tags) {
    if (tag === reducedMotionTag) shot.reducedMotion = true;
    else if (isVisionFilter(tag)) shot.vision = tag;
    else if (isVariantName(tag)) shot.variant = tag;
    else if (/^[a-z][a-z0-9-]*$/u.test(tag) && shot.state === null) shot.state = tag;
    else return null;
  }
  return shot;
}

// ---------------------------------------------------------------------------------------------
// Interaction states: `--interact <name>=<step>[;<step>…]`.

export type InteractionStep =
  | { kind: "hover" | "click" | "focus"; selector: string }
  | { kind: "key"; key: string; keyCode: string; modifiers: string[] }
  | { kind: "wait"; ms: number };

export interface Interaction {
  name: string;
  /** The steps as typed, kept for the sidecar. */
  source: string;
  steps: InteractionStep[];
  /**
   * Where the state may come out byte-identical to its plain frame (a step that changes nothing by
   * design): `"all"`, or the variants named by an `unchanged:<variant>[,…]` step; none by default,
   * so an identical shot fails (T212 round 3).
   */
  unchanged: "all" | readonly string[];
}

/** DOM key names to Electron's `sendInputEvent` key codes. */
const keyCodes: Readonly<Record<string, string>> = {
  ArrowUp: "Up",
  ArrowDown: "Down",
  ArrowLeft: "Left",
  ArrowRight: "Right",
  Enter: "Return",
  Escape: "Escape",
  Esc: "Escape",
  Tab: "Tab",
  Home: "Home",
  End: "End",
  PageUp: "PageUp",
  PageDown: "PageDown",
  Space: "Space",
  " ": "Space",
  Backspace: "Backspace",
  Delete: "Delete"
};

const modifierNames = ["Shift", "Control", "Alt", "Meta"] as const;

/** Names an interaction state may not take: they are the tags the other dimensions use. */
export const reservedStateNames: readonly string[] = [
  "focus",
  reducedMotionTag,
  "greyscale",
  "deutan",
  "protan"
];

export function parseStep(source: string): InteractionStep {
  const colon = source.indexOf(":");
  const kind = (colon < 0 ? source : source.slice(0, colon)).trim();
  const rest = colon < 0 ? "" : source.slice(colon + 1).trim();
  if (kind === "hover" || kind === "click" || kind === "focus") {
    if (rest === "") throw new Error(`The step ${kind} needs a CSS selector: ${kind}:<selector>`);
    return { kind, selector: rest };
  }
  if (kind === "wait") {
    const ms = Number(rest);
    if (!Number.isInteger(ms) || ms < 0 || ms > 2000)
      throw new Error(`wait takes whole milliseconds from 0 to 2000, not "${rest}"`);
    return { kind, ms };
  }
  if (kind === "key") {
    const parts = rest.split("+").map((part) => part.trim());
    const key = parts.pop() ?? "";
    const modifiers = parts;
    for (const modifier of modifiers)
      if (!(modifierNames as readonly string[]).includes(modifier))
        throw new Error(`Unknown key modifier ${modifier}; one of ${modifierNames.join(", ")}`);
    const keyCode = keyCodes[key] ?? (/^[A-Za-z0-9]$/u.test(key) ? key.toUpperCase() : undefined);
    if (keyCode === undefined)
      throw new Error(
        `Unknown key ${key}; one of ${Object.keys(keyCodes).join(", ")} or a letter or digit`
      );
    return { kind, key, keyCode, modifiers };
  }
  throw new Error(`Unknown step ${kind}; one of hover, click, focus, key, wait`);
}

/** `name=step;step`: the steps run in order after the surface is mounted, then the shot is taken. */
export function parseInteraction(argument: string): Interaction {
  const equals = argument.indexOf("=");
  if (equals < 1) throw new Error(`--interact is <name>=<step>[;<step>…], not "${argument}"`);
  const name = argument.slice(0, equals).trim();
  if (!/^[a-z][a-z0-9-]*$/u.test(name))
    throw new Error(`An interaction name is lower-case letters, digits and dashes, not "${name}"`);
  if (reservedStateNames.includes(name)) throw new Error(`${name} is a reserved state name`);
  if (isVisionFilter(name)) throw new Error(`${name} is a vision filter, not a state name`);
  if (isVariantName(name)) throw new Error(`${name} is a variant name, not a state name`);
  const source = argument.slice(equals + 1).trim();
  const parts = source
    .split(";")
    .map((step) => step.trim())
    .filter(Boolean);
  let unchanged: Interaction["unchanged"] = [];
  const steps = parts
    .filter((part) => {
      if (part === "unchanged") unchanged = "all";
      else if (part.startsWith("unchanged:")) {
        const named = part
          .slice("unchanged:".length)
          .split(",")
          .map((each) => each.trim());
        for (const variant of named)
          if (!isVariantName(variant)) throw new Error(`unchanged: ${variant} is not a variant`);
        if (unchanged !== "all") unchanged = [...unchanged, ...named];
      } else return true;
      return false;
    })
    .map(parseStep);
  if (steps.length === 0) throw new Error(`The interaction ${name} has no steps`);
  return { name, source, steps, unchanged };
}
