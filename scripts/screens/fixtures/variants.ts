/**
 * The registry of named fixture variants: what `--variant <name>` accepts, the data each one builds
 * for a locale, and the design record's frame it is compared with on a contact sheet.
 *
 * A screen module reads the active variant with `screenVariant(family)` (`workspace/screen-variant.ts`
 * in the renderer); the screens page sets it before each mount. An unknown name is refused here, so
 * a typo never renders a default dataset under the wrong name.
 *
 * Adding a variant: write its generator in this folder (pure, seeded, pt-BR and en text, no Node
 * import), add its name to `families` and its builder to `buildVariantData`, add a determinism case
 * to `variants.test.ts`, then read it in the surface's screen module.
 */
import type { LanguageCode } from "../../../packages/i18n/src/index";
import { buildDensity, densityVariantNames, type DensityVariantName } from "./density";
import { buildDiff, diffVariantNames, type DiffVariantName } from "./diff";
import { buildInbox, inboxVariantNames, type InboxVariantName } from "./inbox";
import { fixtureLanguage, type FixtureLanguage } from "./lang";
import { buildNeighbours, neighboursVariantNames, type NeighboursVariantName } from "./neighbours";
import { buildRamo, ramoVariantNames, type RamoVariantName } from "./ramo";
import { buildRelation, relationVariantNames, type RelationVariantName } from "./relation";
import { buildSettings, settingsVariantNames, type SettingsVariantName } from "./settings";
import { buildTree, treeVariantNames, type TreeVariantName } from "./tree";

export type VariantFamily =
  | "neighbours"
  | "panel"
  | "topics"
  | "ramo"
  | "diff"
  | "density"
  | "relation"
  | "settings"
  | "inbox";

const names = (prefix: string, list: readonly string[]): string[] =>
  list.filter((name) => name.startsWith(`${prefix}-`));

/** Each family's variants, in the order the card lists them. */
export const families: Readonly<Record<VariantFamily, readonly string[]>> = {
  neighbours: names("neighbours", neighboursVariantNames),
  panel: names("panel", neighboursVariantNames),
  topics: treeVariantNames,
  ramo: ramoVariantNames,
  diff: diffVariantNames,
  density: densityVariantNames,
  relation: relationVariantNames,
  settings: settingsVariantNames,
  inbox: inboxVariantNames
};

export const variantNames: readonly string[] = Object.values(families).flat();

export function variantFamily(name: string): VariantFamily {
  for (const [family, list] of Object.entries(families) as [VariantFamily, readonly string[]][])
    if (list.includes(name)) return family;
  throw new Error(unknownVariantMessage(name));
}

export function unknownVariantMessage(name: string): string {
  return `Unknown variant ${name}; one of ${variantNames.join(", ")} (or a family: ${Object.keys(
    families
  )
    .map((family) => `${family}-*`)
    .join(", ")})`;
}

export function isVariantName(name: string): boolean {
  return variantNames.includes(name);
}

/**
 * Expands the names a run asked for: a family wildcard (`neighbours-*`) is every variant of the family,
 * a duplicate is dropped, an unknown name throws. Order is the order asked, then the family's.
 */
export function expandVariants(requested: readonly string[]): string[] {
  const out: string[] = [];
  for (const name of requested) {
    const wildcard = /^([a-z]+)-\*$/u.exec(name)?.[1];
    if (wildcard !== undefined) {
      const list = (families as Readonly<Record<string, readonly string[] | undefined>>)[wildcard];
      if (!list) throw new Error(unknownVariantMessage(name));
      out.push(...list);
    } else if (isVariantName(name)) out.push(name);
    else throw new Error(unknownVariantMessage(name));
  }
  return [...new Set(out)];
}

/** What the page hands a screen module: the name, the language it was built in and the data. */
export interface ScreenVariantPayload {
  name: string;
  family: VariantFamily;
  /** The interface language of the run. */
  locale: LanguageCode;
  /** The language of the fixture's text (English for es, fr and it). */
  language: FixtureLanguage;
  data: unknown;
}

export function buildVariantData(name: string, language: FixtureLanguage): unknown {
  switch (variantFamily(name)) {
    case "neighbours":
    case "panel":
      return buildNeighbours(name as NeighboursVariantName, language);
    case "topics":
      return buildTree(name as TreeVariantName, language);
    case "ramo":
      return buildRamo(name as RamoVariantName, language);
    case "diff":
      return buildDiff(name as DiffVariantName, language);
    case "density":
      return buildDensity(name as DensityVariantName, language);
    case "relation":
      return buildRelation(name as RelationVariantName, language);
    case "settings":
      return buildSettings(name as SettingsVariantName, language);
    case "inbox":
      return buildInbox(name as InboxVariantName, language);
  }
}

export function buildVariant(name: string, locale: LanguageCode): ScreenVariantPayload {
  const language = fixtureLanguage(locale);
  return {
    name,
    family: variantFamily(name),
    locale,
    language,
    data: buildVariantData(name, language)
  };
}

/** A frame of the design record's PNG that shows the same dataset, for the contact sheet. */
export interface RecordFrame {
  /** Under `docs/design/f6-mockups/`, with `{theme}` for `dark` or `light`. */
  file: string;
  /** The frame's top edge and height in the record's PNG (frames are 900 px tall). */
  top: number;
  height: number;
  /** Said under the record's frame when it is not the same dataset. */
  note?: string;
}

export const recordFrames: Readonly<Record<string, RecordFrame>> = {
  "neighbours-11": { file: "mock-relations.{theme}.png", top: 0, height: 900 },
  "neighbours-40": { file: "mock-relations.{theme}.png", top: 900, height: 900 },
  "topics-30": { file: "mock-shape.{theme}.png", top: 0, height: 900 },
  "topics-300": { file: "mock-shape.{theme}.png", top: 900, height: 900 },
  "ramo-19": { file: "mock-branch.{theme}.png", top: 0, height: 900 },
  "diff-6": {
    file: "mock-diff.{theme}.png",
    top: 0,
    height: 900,
    note: "the record's Antes has its own counts; this fixture derives them from topics-30 (D3)"
  }
};
