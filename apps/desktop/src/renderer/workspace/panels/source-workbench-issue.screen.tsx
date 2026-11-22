import { screenLocale } from "../screen-locale";
import type { ScreenModule } from "../surfaces";
import { FramedSource } from "./source-screen-frame";
import {
  issueDetail,
  workbenchFixtures,
  workbenchIssueAddress
} from "./source/source-workbench-fixtures";

export const surface = "source-workbench-issue";

const locale = screenLocale();

/**
 * A periodical issue's workbench (D47, frame 1f): "Artigos", 3 of its 6 planned articles written,
 * ordered by first page, "Escrever artigo" N. The issue was imported with its own text, so its
 * summary rolls up from the articles: on "Visão geral" the stale line carries "Atualizar resumo da
 * edição" (A2's outcome; `--interact overview=click:[data-tab="overview"]`).
 */
export const fixtures: ScreenModule["fixtures"] = {
  success: workbenchFixtures({ locale }),
  empty: workbenchFixtures({ locale, gone: true })
};

export function render() {
  return (
    <FramedSource
      surface={surface}
      address={workbenchIssueAddress}
      title={issueDetail(locale).title}
    />
  );
}
