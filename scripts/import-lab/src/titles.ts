/**
 * Title normalization and matching: the conversion package's (`structure/title-match.ts`), which
 * the app's structure reading shares with the lab's score step.
 */
export {
  editDistance,
  foldText,
  normalizeTitle,
  romanValue,
  titlesMatchExactly,
  titlesMatchFuzzily,
  type NormalizedTitle
} from "@app/conversion";
