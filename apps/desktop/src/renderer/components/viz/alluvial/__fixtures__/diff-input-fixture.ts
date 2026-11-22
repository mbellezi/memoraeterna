import type { DiffFixtureInput } from "../../__fixtures__/diff-fixtures";

/**
 * The harness's alluvial fixtures (`scripts/screens/fixtures/diff.ts`: `diff-6`, the record's
 * proposal on the `topics-30` library, and `diff-12`, three areas with 12 blocks a side) for the
 * tests. The renderer does not import from `scripts/`; a test reads the generator at run time.
 */
const generator = new URL(
  "../../../../../../../../scripts/screens/fixtures/diff.ts",
  import.meta.url
).pathname;

export async function loadDiffInput(
  variant: "diff-6" | "diff-12",
  language: "pt-BR" | "en" = "pt-BR"
): Promise<DiffFixtureInput> {
  const module = (await import(/* @vite-ignore */ generator)) as {
    buildDiff: (variant: string, language: string) => DiffFixtureInput;
  };
  return module.buildDiff(variant, language);
}
