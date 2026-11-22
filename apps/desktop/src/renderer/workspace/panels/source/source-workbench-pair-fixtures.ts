import type { ScreenModule } from "../../surfaces";
import { workbenchFixtures } from "./source-workbench-fixtures";

/**
 * The fixture set of the book and its first chapter side by side, with no draft ("Escrever
 * capítulo 6"): each panel reads and answers N for itself (T240).
 */
export function workbenchPairFixtures(locale: string): ScreenModule["fixtures"] {
  return {
    success: workbenchFixtures({ locale }),
    empty: workbenchFixtures({ locale, gone: true })
  };
}
