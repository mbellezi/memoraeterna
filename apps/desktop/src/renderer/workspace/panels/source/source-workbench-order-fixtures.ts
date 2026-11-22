import type { ScreenModule } from "../../surfaces";
import { workbenchFixtures } from "./source-workbench-fixtures";

/**
 * The fixture set of the order screen: the book with no draft, and two chapters that share the
 * number 3 (chapter 4 was saved as a second "3"), as "Ordenar capítulos" opens on them (T240 r3).
 */
export function workbenchOrderFixtures(locale: string): ScreenModule["fixtures"] {
  return {
    success: workbenchFixtures({ locale, sharedNumber: true }),
    empty: workbenchFixtures({ locale, emptyBook: true })
  };
}
