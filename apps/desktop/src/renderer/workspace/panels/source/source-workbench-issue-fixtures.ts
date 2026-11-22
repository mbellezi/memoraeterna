import type { ScreenModule } from "../../surfaces";
import { workbenchFixtures } from "./source-workbench-fixtures";

/** The fixture set of the issue's screen: its articles (3 of 6 planned) and, on "Visão geral", the stale line with A2's action (T240). */
export function workbenchIssueFixtures(locale: string): ScreenModule["fixtures"] {
  return {
    success: workbenchFixtures({ locale }),
    empty: workbenchFixtures({ locale, gone: true })
  };
}
