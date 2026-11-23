import { screenLocale } from "../../../../screen-locale";
import type { ScreenModule } from "../../../../surfaces";
import { FramedSource } from "../../../source-screen-frame";
import {
  emptyBookDetail,
  workbenchBookAddress,
  workbenchFixtures
} from "../../source-workbench-fixtures";
import { pdfContents, pdfContentsEn } from "./contents-fixtures";
import { PlannerSeedContext } from "./Planner";

export const surface = "source-plan";

const locale = screenLocale();

/**
 * "Planejar pelo sumário" on a new book (T242, D47 frame 5b): a PDF's contents pasted, seven
 * chapters read with their pages and the preface and the notes waiting in their place, "Notas"
 * kept as a part without a number. "Guardar plano" (`--interact saved=click:[data-plan-save]`) shows
 * the planned rows (5c): "Plano guardado: 8 capítulos", "Escrever capítulo 1" focused. Empty: the
 * book is gone.
 */
const seed = {
  text: locale.startsWith("pt") ? pdfContents : pdfContentsEn,
  decisions: { 8: { kind: "keep" as const } },
  open: true
};

/** The book as one read: the save's guard compares the instant the planner opened on. */
function stable<T extends Record<string, unknown>>(all: T): T {
  const read = all["knowledge.getSourceDetail"] as (id: string) => unknown;
  const seen = new Map<string, unknown>();
  return {
    ...all,
    "knowledge.getSourceDetail": (id: string) => {
      if (!seen.has(id)) seen.set(id, read(id));
      return seen.get(id);
    }
  };
}

export const fixtures: ScreenModule["fixtures"] = {
  success: stable(workbenchFixtures({ locale, emptyBook: true })),
  empty: workbenchFixtures({ locale, gone: true })
};

export function render() {
  return (
    <PlannerSeedContext.Provider value={seed}>
      <FramedSource
        surface={surface}
        address={workbenchBookAddress}
        title={emptyBookDetail(locale).title}
      />
    </PlannerSeedContext.Provider>
  );
}
