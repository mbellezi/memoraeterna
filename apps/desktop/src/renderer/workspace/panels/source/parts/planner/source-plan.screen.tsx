import { screenLocale } from "../../../../screen-locale";
import type { ScreenModule } from "../../../../surfaces";
import { FramedSource, useModeSeed } from "../../../source-screen-frame";
import {
  emptyBookDetail,
  workbenchBookAddress,
  workbenchFixtures
} from "../../source-workbench-fixtures";
import { pdfContents, pdfContentsEn, stableReads as stable } from "./contents-fixtures";
import { PlannerSeedContext, type PlannerSeed } from "./Planner";

export const surface = "source-plan";

const locale = screenLocale();

/**
 * "Planejar pelo sumário" on a new book (T242, D47 frame 5b). Success: a PDF's contents pasted,
 * seven chapters read with their pages and the preface and the notes waiting in their place, "Notas"
 * kept as a part without a number. "Guardar plano" (`--interact saved=click:[data-plan-save]`) shows
 * the planned rows (5c): "Plano guardado: 7 capítulos e 1 parte sem número…", "Escrever capítulo 1"
 * focused. Empty: the planner as it opens, nothing pasted yet, with its example line (G5). The
 * other moments (a paste with no line read, a refused save) are `source-plan-problems`.
 */
const pasted: PlannerSeed = {
  text: locale.startsWith("pt") ? pdfContents : pdfContentsEn,
  choices: { 8: { kind: "keep", number: "" } },
  open: true
};
const start: PlannerSeed = { text: "", open: true };

export const fixtures: ScreenModule["fixtures"] = {
  success: { ...stable(workbenchFixtures({ locale, emptyBook: true })), "screens.seed": pasted },
  empty: { ...stable(workbenchFixtures({ locale, emptyBook: true })), "screens.seed": start }
};

function SeededPlanner() {
  const seed = useModeSeed<PlannerSeed>();
  return (
    <PlannerSeedContext.Provider value={seed}>
      <FramedSource
        surface={surface}
        address={workbenchBookAddress}
        title={emptyBookDetail(locale).title}
        workbenchState
      />
    </PlannerSeedContext.Provider>
  );
}

export function render() {
  return <SeededPlanner />;
}
