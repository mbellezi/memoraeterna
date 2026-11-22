import type { ScreenModule } from "../../surfaces";
import { workbenchFixtures } from "./source-workbench-fixtures";

/** The fixture set of a chapter's screen: its line with its neighbours and the book's card naming yesterday's draft (T240). */
export function workbenchPartFixtures(locale: string): ScreenModule["fixtures"] {
  return {
    success: workbenchFixtures({ locale, draft: true }),
    empty: workbenchFixtures({ locale, gone: true })
  };
}
