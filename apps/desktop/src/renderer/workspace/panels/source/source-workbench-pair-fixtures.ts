import type { ScreenModule } from "../../surfaces";
import { workbenchFixtures } from "./source-workbench-fixtures";

/** The fixture set of the book and its chapter 7 side by side: each panel reads and answers N for itself (T240). */
export function workbenchPairFixtures(locale: string): ScreenModule["fixtures"] {
  return {
    success: workbenchFixtures({ locale, draft: true }),
    empty: workbenchFixtures({ locale, gone: true })
  };
}
